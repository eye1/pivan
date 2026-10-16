//! Offline Inspector-v3 encoded dominance, not GC strength or native footprint.
use serde::{
    de::{self, SeqAccess, Visitor},
    Deserialize, Deserializer,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap},
    fmt,
    fs::{self, OpenOptions},
    io::{self, BufReader, Read},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::PathBuf,
};

const NONE: u32 = u32::MAX;
const INPUT_CAP: u64 = 128 * 1024 * 1024;
const NODE_CAP: usize = 2_500_000;
const EDGE_CAP: usize = 5_000_000;
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Debug)]
struct Packed<const LIMIT: usize>(Vec<[u32; 4]>);
impl<'de, const LIMIT: usize> Deserialize<'de> for Packed<LIMIT> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        struct Rows<const L: usize>;
        impl<'de, const L: usize> Visitor<'de> for Rows<L> {
            type Value = Packed<L>;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("bounded uint32 quadruples")
            }
            fn visit_seq<A: SeqAccess<'de>>(
                self,
                mut seq: A,
            ) -> std::result::Result<Self::Value, A::Error> {
                let mut rows = Vec::with_capacity(L);
                while let Some(a) = seq.next_element::<u32>()? {
                    if rows.len() == L {
                        return Err(de::Error::custom("packed-table-budget"));
                    }
                    let mut row = [a, 0, 0, 0];
                    for cell in row.iter_mut().skip(1) {
                        *cell = seq
                            .next_element()?
                            .ok_or_else(|| de::Error::custom("unaligned-table"))?;
                    }
                    rows.push(row);
                }
                Ok(Packed(rows))
            }
        }
        d.deserialize_seq(Rows::<LIMIT>)
    }
}

fn bounded<'de, D, T, const LIMIT: usize>(d: D) -> std::result::Result<Vec<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    struct Items<T, const L: usize>(std::marker::PhantomData<T>);
    impl<'de, T: Deserialize<'de>, const L: usize> Visitor<'de> for Items<T, L> {
        type Value = Vec<T>;
        fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
            f.write_str("bounded array")
        }
        fn visit_seq<A: SeqAccess<'de>>(
            self,
            mut seq: A,
        ) -> std::result::Result<Self::Value, A::Error> {
            let mut items = Vec::new();
            while let Some(item) = seq.next_element()? {
                if items.len() == L {
                    return Err(de::Error::custom("array-budget"));
                }
                items.push(item);
            }
            Ok(items)
        }
    }
    d.deserialize_seq(Items::<T, LIMIT>(std::marker::PhantomData))
}

#[derive(Deserialize)]
struct Envelope {
    version: u32,
    recording: Recording,
}
#[derive(Deserialize)]
struct Recording {
    #[serde(deserialize_with = "bounded::<_, _, 100000>")]
    records: Vec<Record>,
}
#[derive(Deserialize)]
struct Record {
    #[serde(rename = "type")]
    kind: String,
    #[serde(rename = "snapshotStringData")]
    snapshot: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Encoded {
    version: u32,
    #[serde(rename = "type")]
    kind: String,
    nodes: Packed<NODE_CAP>,
    edges: Packed<EDGE_CAP>,
    #[serde(rename = "nodeClassNames", deserialize_with = "bounded::<_, _, 10000>")]
    classes: Vec<String>,
    #[serde(rename = "edgeTypes", deserialize_with = "bounded::<_, _, 4>")]
    kinds: Vec<String>,
    #[serde(rename = "edgeNames", deserialize_with = "bounded::<_, _, 200000>")]
    names: Vec<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Selection {
    id: u32,
}
struct Csr {
    offsets: Vec<u32>,
    edges: Vec<u32>,
}
struct Graph {
    data: Encoded,
    out: Csr,
    incoming: Csr,
}

fn csr(edges: &[[u32; 4]], endpoint: usize, count: usize) -> Csr {
    let mut offsets = vec![0; count + 1];
    for edge in edges {
        offsets[edge[endpoint] as usize + 1] += 1;
    }
    for i in 1..offsets.len() {
        offsets[i] += offsets[i - 1];
    }
    let mut next = offsets[..count].to_vec();
    let mut ordered = vec![0; edges.len()];
    for (i, edge) in edges.iter().enumerate() {
        let v = edge[endpoint] as usize;
        ordered[next[v] as usize] = i as u32;
        next[v] += 1;
    }
    Csr {
        offsets,
        edges: ordered,
    }
}
impl Graph {
    fn new(mut data: Encoded) -> Result<Self> {
        if data.version != 3 || data.kind != "Inspector" {
            return Err("unsupported-graph-schema");
        }
        if data.nodes.0.is_empty() || data.nodes.0.len() > NODE_CAP || data.edges.0.len() > EDGE_CAP
        {
            return Err("graph-budget");
        }
        if data.classes.is_empty()
            || data.classes.len() > 10000
            || data.kinds.len() > 4
            || data.names.len() > 200000
        {
            return Err("string-table-budget");
        }
        if data
            .classes
            .iter()
            .chain(data.kinds.iter())
            .chain(data.names.iter())
            .map(String::len)
            .sum::<usize>()
            > 8 * 1024 * 1024
        {
            return Err("string-byte-budget");
        }
        for (i, kind) in data.kinds.iter().enumerate() {
            if !matches!(
                kind.as_str(),
                "Internal" | "Property" | "Variable" | "Index"
            ) || data.kinds[..i].contains(kind)
            {
                return Err("unsupported-edge-kind");
            }
        }
        if data.nodes.0[0] != [0, 0, 0, 0] || data.classes[0] != "<root>" {
            return Err("invalid-root");
        }
        let mut index = HashMap::with_capacity(data.nodes.0.len());
        for (i, node) in data.nodes.0.iter().enumerate() {
            if node[2] as usize >= data.classes.len() || node[3] > 7 {
                return Err("invalid-node");
            }
            if index.insert(node[0], i as u32).is_some() {
                return Err("duplicate-node-id");
            }
        }
        for edge in &mut data.edges.0 {
            let kind = data
                .kinds
                .get(edge[2] as usize)
                .ok_or("invalid-edge-kind-index")?;
            match kind.as_str() {
                "Property" | "Variable" if edge[3] as usize >= data.names.len() => {
                    return Err("invalid-edge-name-index")
                }
                "Internal" if edge[3] != 0 => return Err("invalid-internal-extra"),
                _ => (),
            }
            edge[0] = *index.get(&edge[0]).ok_or("dangling-edge-source")?;
            edge[1] = *index.get(&edge[1]).ok_or("dangling-edge-target")?;
        }
        drop(index);
        let out = csr(&data.edges.0, 0, data.nodes.0.len());
        let incoming = csr(&data.edges.0, 1, data.nodes.0.len());
        Ok(Self {
            data,
            out,
            incoming,
        })
    }
    fn outgoing(&self, v: usize) -> &[u32] {
        &self.out.edges[self.out.offsets[v] as usize..self.out.offsets[v + 1] as usize]
    }
    fn predecessors(&self, v: usize) -> &[u32] {
        &self.incoming.edges
            [self.incoming.offsets[v] as usize..self.incoming.offsets[v + 1] as usize]
    }
    fn class(&self, v: usize) -> &str {
        class_tag(&self.data.classes[self.data.nodes.0[v][2] as usize])
    }
}

struct Dominance {
    idom: Vec<u32>,
    bytes: Vec<u64>,
    nodes: Vec<u32>,
    order: Vec<u32>,
}
fn evaluate(
    v: u32,
    ancestor: &mut [u32],
    label: &mut [u32],
    semi: &[u32],
    trail: &mut Vec<u32>,
) -> u32 {
    trail.clear();
    let mut x = v;
    while ancestor[x as usize] != 0 && ancestor[ancestor[x as usize] as usize] != 0 {
        trail.push(x);
        x = ancestor[x as usize];
    }
    for &x in trail.iter().rev() {
        let a = ancestor[x as usize];
        if semi[label[a as usize] as usize] < semi[label[x as usize] as usize] {
            label[x as usize] = label[a as usize];
        }
        ancestor[x as usize] = ancestor[a as usize];
    }
    label[v as usize]
}
fn dominate(g: &Graph) -> Result<Dominance> {
    let n = g.data.nodes.0.len();
    let mut dfs = vec![0u32; n];
    dfs[0] = 1;
    let mut order = Vec::with_capacity(n + 1);
    order.extend([0, 0]);
    let mut parent = Vec::with_capacity(n + 1);
    parent.extend([0, 0]);
    let mut stack = Vec::with_capacity(n);
    stack.push(0u32);
    let mut next = g.out.offsets[..n].to_vec();
    while let Some(&v) = stack.last() {
        let v = v as usize;
        if next[v] == g.out.offsets[v + 1] {
            stack.pop();
            continue;
        }
        let e = g.out.edges[next[v] as usize] as usize;
        next[v] += 1;
        let w = g.data.edges.0[e][1] as usize;
        if dfs[w] == 0 {
            dfs[w] = order.len() as u32;
            order.push(w as u32);
            parent.push(dfs[v]);
            stack.push(w as u32);
        }
    }
    drop(stack);
    drop(next);
    let count = order.len() - 1;
    let mut semi: Vec<u32> = (0..=count as u32).collect();
    let mut label = semi.clone();
    let mut ancestor = vec![0u32; count + 1];
    let mut immediate = vec![0u32; count + 1];
    let mut bucket_head = vec![0u32; count + 1];
    let mut bucket_next = vec![0u32; count + 1];
    let mut trail = Vec::new();
    for w in (2..=count).rev() {
        for &edge in g.predecessors(order[w] as usize) {
            let v = dfs[g.data.edges.0[edge as usize][0] as usize];
            if v != 0 {
                let u = evaluate(v, &mut ancestor, &mut label, &semi, &mut trail);
                semi[w] = semi[w].min(semi[u as usize]);
            }
        }
        let s = semi[w] as usize;
        bucket_next[w] = bucket_head[s];
        bucket_head[s] = w as u32;
        let p = parent[w] as usize;
        ancestor[w] = p as u32;
        let mut v = bucket_head[p];
        bucket_head[p] = 0;
        while v != 0 {
            let u = evaluate(v, &mut ancestor, &mut label, &semi, &mut trail);
            immediate[v as usize] = if semi[u as usize] < semi[v as usize] {
                u
            } else {
                p as u32
            };
            v = bucket_next[v as usize];
        }
    }
    for w in 2..=count {
        if immediate[w] != semi[w] {
            immediate[w] = immediate[immediate[w] as usize];
        }
        if immediate[w] == 0 || immediate[w] >= w as u32 {
            return Err("invalid-dominator-order");
        }
    }
    let mut idom = vec![NONE; n];
    idom[0] = 0;
    let mut bytes = vec![0u64; n];
    let mut nodes = vec![0u32; n];
    for &v in &order[1..] {
        bytes[v as usize] = u64::from(g.data.nodes.0[v as usize][1]);
        nodes[v as usize] = 1;
    }
    for w in (2..=count).rev() {
        let v = order[w] as usize;
        let p = order[immediate[w] as usize] as usize;
        idom[v] = p as u32;
        bytes[p] += bytes[v];
        nodes[p] += nodes[v];
    }
    Ok(Dominance {
        idom,
        bytes,
        nodes,
        order,
    })
}

fn class_tag(s: &str) -> &str {
    match s {
        "<root>"
        | "Object"
        | "Array"
        | "String"
        | "string"
        | "Function"
        | "Map"
        | "Set"
        | "WeakMap"
        | "WeakSet"
        | "Promise"
        | "ArrayBuffer"
        | "Structure"
        | "JSLexicalEnvironment"
        | "JSGlobalObject"
        | "JSObject"
        | "JSArray"
        | "JSString"
        | "JSFunction"
        | "DOMWindow"
        | "Window"
        | "Internal"
        | "FiberNode"
        | "HTMLElement"
        | "HTMLDivElement"
        | "HTMLDocument"
        | "HTMLInputElement"
        | "HTMLSpanElement"
        | "HTMLButtonElement"
        | "HTMLBodyElement"
        | "HTMLHtmlElement"
        | "ResizeObserver"
        | "Butterfly"
        | "ArrayStorage"
        | "FunctionExecutable"
        | "ProgramExecutable"
        | "ModuleProgramExecutable"
        | "JSModuleEnvironment"
        | "Symbol"
        | "RegExp"
        | "Error"
        | "Date" => s,
        _ => "Other",
    }
}
fn property_tag(s: &str) -> &str {
    match s {
        "store" | "state" | "currentState" | "current" | "workspace" | "workspaceSummary"
        | "summary" | "root" | "epics" | "tasks" | "piRpc" | "sessions" | "activityLog"
        | "children" | "callback" | "globalThis" | "memoizedState" | "memoizedProps"
        | "pendingProps" | "updateQueue" | "alternate" | "return" | "child" | "sibling"
        | "stateNode" | "elementType" | "value" | "next" | "deps" | "onOpenFile"
        | "onSelectTab" | "handlers" | "registrations" | "payload" | "nav" | "prototype"
        | "constructor" => s,
        _ => "other-property",
    }
}
fn shortest_paths(g: &Graph) -> Vec<u32> {
    let mut parents = vec![NONE; g.data.nodes.0.len()];
    parents[0] = NONE - 1;
    let mut queue = Vec::with_capacity(parents.len());
    queue.push(0usize);
    let mut pos = 0;
    while pos < queue.len() {
        let v = queue[pos];
        pos += 1;
        for &e in g.outgoing(v) {
            let w = g.data.edges.0[e as usize][1] as usize;
            if parents[w] == NONE {
                parents[w] = e;
                queue.push(w);
            }
        }
    }
    parents
}
fn row(g: &Graph, d: &Dominance, paths: &[u32], v: usize) -> Value {
    let mut path = Vec::new();
    let mut cur = v;
    while cur != 0 && path.len() < 32 && paths[cur] != NONE {
        let e = g.data.edges.0[paths[cur] as usize];
        let kind = &g.data.kinds[e[2] as usize];
        let tag = if kind == "Property" || kind == "Variable" {
            property_tag(&g.data.names[e[3] as usize])
        } else {
            kind
        };
        path.push(json!({"fromNodeId":g.data.nodes.0[e[0] as usize][0],"fromClass":g.class(e[0] as usize),"edgeKind":kind,"edgeLabel":tag,"toClass":g.class(cur)}));
        cur = e[0] as usize;
    }
    path.reverse();
    json!({"nodeId":g.data.nodes.0[v][0],"class":g.class(v),"selfEstimateBytes":g.data.nodes.0[v][1],"encodedDominatedEstimateBytes":d.bytes[v],"encodedDominatedNodes":d.nodes[v],"immediateDominatorId":if d.idom[v]==NONE {None} else {Some(g.data.nodes.0[d.idom[v] as usize][0])},"oneEncodedRootPath":path,"pathTruncated":cur!=0})
}
fn summary(g: &Graph, selected: &[Selection]) -> Result<Value> {
    if selected.len() > 64 {
        return Err("selection-budget");
    }
    let d = dominate(g)?;
    let paths = shortest_paths(g);
    let mut ranked: Vec<usize> = (1..g.data.nodes.0.len())
        .filter(|&v| d.idom[v] != NONE)
        .collect();
    ranked.sort_unstable_by_key(|&v| (std::cmp::Reverse(d.bytes[v]), g.data.nodes.0[v][0]));
    let top: Vec<_> = ranked
        .iter()
        .take(32)
        .map(|&v| row(g, &d, &paths, v))
        .collect();
    let partition: Vec<_> = ranked
        .iter()
        .filter(|&&v| d.idom[v] == 0)
        .take(24)
        .map(|&v| row(g, &d, &paths, v))
        .collect();
    let partition_total: u64 = ranked
        .iter()
        .filter(|&&v| d.idom[v] == 0)
        .map(|&v| d.bytes[v])
        .sum();
    if partition_total != d.bytes[0] {
        return Err("root-partition-mismatch");
    }
    let mut chosen = Vec::new();
    for selection in selected {
        let v = g
            .data
            .nodes
            .0
            .iter()
            .position(|n| n[0] == selection.id)
            .ok_or("missing-selected-node")?;
        if chosen.contains(&v) || v == 0 || d.idom[v] == NONE {
            return Err("duplicate-root-or-unreachable-selection");
        }
        chosen.push(v);
    }
    let mut selected_subtree = vec![false; g.data.nodes.0.len()];
    for &v in &chosen {
        selected_subtree[v] = true;
    }
    let mut union_bytes = 0u64;
    let mut union_nodes = 0u64;
    let mut union_classes: BTreeMap<String, (u64, u64)> = BTreeMap::new();
    for &node in &d.order[2..] {
        let v = node as usize;
        let p = d.idom[v] as usize;
        selected_subtree[v] |= selected_subtree[p];
        if selected_subtree[v] {
            union_bytes += u64::from(g.data.nodes.0[v][1]);
            union_nodes += 1;
            let entry = union_classes.entry(g.class(v).to_owned()).or_default();
            entry.0 += 1;
            entry.1 += u64::from(g.data.nodes.0[v][1]);
        }
    }
    let chosen_rows: Vec<_> = chosen.iter().map(|&v| row(g, &d, &paths, v)).collect();
    Ok(json!({
        "schema": "pivan.encoded-dominators.v1",
        "graphStructureValidated": true,
        "nodes": g.data.nodes.0.len(), "edges": g.data.edges.0.len(),
        "rootReachableNodes": d.nodes[0],
        "unreachableNodes": g.data.nodes.0.len() - d.nodes[0] as usize,
        "totalNodeEstimateBytes": g.data.nodes.0.iter().map(|n| u64::from(n[1])).sum::<u64>(),
        "rootReachableEstimateBytes": d.bytes[0], "rootPartitionEstimateBytes": partition_total,
        "rankedEncodedDominators": top, "largestDisjointRootBranches": partition,
        "selectedNodes": chosen_rows,
        "selectedDominatedUnion": {"nodes": union_nodes, "estimateBytes": union_bytes, "classesCountAndBytes": union_classes},
        "edgeStrength": "not-encoded-by-Inspector-v3", "allocationCreatorStacks": null,
        "limits": [
            "Encoded graph dominance only; weak/ephemeron strength and omitted native roots are unproved.",
            "Node estimates are not physical footprint or complete backing/native allocation bytes.",
            "Ranked subtrees overlap; only the explicit union/root partition avoids double counting.",
            "A saved graph does not establish current retention, object survival or release savings.",
            "Top lists and root paths are bounded projections; unknown labels are redacted, not absent edges."
        ]
    }))
}

const USAGE: &str = "pivan-heap-analyze INPUT [--format export|graph] [--snapshot N] [--select ID,ID]\nOffline only. Export snapshot ordinals start at 1; default format is export.\nLimits: 128 MiB input, 2500000 nodes, 5000000 edges, 64 selected nonroot nodes.\nOutput is estimated encoded-graph accounting, NOT physical memory or GC-strength proof.";

struct HashedReader<R> {
    inner: R,
    hash: Sha256,
}
impl<R: Read> Read for HashedReader<R> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let n = self.inner.read(buffer)?;
        self.hash.update(&buffer[..n]);
        Ok(n)
    }
}
fn identity(info: &fs::Metadata) -> (u64, u64, u64, i64, i64) {
    (
        info.dev(),
        info.ino(),
        info.len(),
        info.mtime(),
        info.mtime_nsec(),
    )
}
fn execute() -> Result<Value> {
    let mut args = std::env::args().skip(1);
    let path = PathBuf::from(args.next().ok_or("missing-input; use --help")?);
    let mut format = "export".to_string();
    let mut ordinal = 1usize;
    let mut selected = Vec::new();
    let mut seen = std::collections::HashSet::new();
    while let Some(option) = args.next() {
        if !seen.insert(option.clone()) {
            return Err("duplicate-option");
        }
        let value = args.next().ok_or("missing-option-value")?;
        match option.as_str() {
            "--format" if value == "export" || value == "graph" => format = value,
            "--snapshot" => ordinal = value.parse().map_err(|_| "invalid-snapshot-ordinal")?,
            "--select" => {
                for id in value.split(',') {
                    if selected.len() == 64 {
                        return Err("selection-budget");
                    }
                    selected.push(Selection {
                        id: id.parse().map_err(|_| "invalid-node-id")?,
                    });
                }
            }
            _ => return Err("unsupported-option; use --help"),
        }
    }
    if ordinal == 0 || ordinal > 100000 || (format == "graph" && seen.contains("--snapshot")) {
        return Err("invalid-snapshot-ordinal-or-format");
    }
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(&path)
        .map_err(|_| "input-unavailable")?;
    let before = file.metadata().map_err(|_| "input-metadata")?;
    if !before.is_file() || before.len() > INPUT_CAP {
        return Err("input-type-or-budget");
    }
    // Hash I/O chunks, not serde_json's individual byte reads.
    let mut reader = BufReader::new(HashedReader {
        inner: (&file).take(INPUT_CAP + 1),
        hash: Sha256::new(),
    });
    let data: Encoded = if format == "graph" {
        serde_json::from_reader(&mut reader).map_err(|_| "invalid-graph-json")?
    } else {
        let envelope: Envelope =
            serde_json::from_reader(&mut reader).map_err(|_| "invalid-wrapper-json")?;
        if envelope.version != 1 || envelope.recording.records.len() > 100000 {
            return Err("invalid-wrapper");
        }
        let mut snapshot = None;
        let mut number = 0;
        for record in envelope.recording.records {
            if let Some(text) = record.snapshot {
                if record.kind != "timeline-record-type-heap-allocations" {
                    return Err("unexpected-snapshot-record");
                }
                number += 1;
                if number == ordinal {
                    snapshot = Some(text);
                }
            }
        }
        serde_json::from_str(&snapshot.ok_or("missing-snapshot")?)
            .map_err(|_| "invalid-graph-json")?
    };
    let input_hash = format!("{:x}", reader.into_inner().hash.finalize());
    if identity(&before) != identity(&file.metadata().map_err(|_| "input-metadata")?)
        || identity(&before)
            != identity(&fs::symlink_metadata(&path).map_err(|_| "input-path-changed")?)
    {
        return Err("input-changed");
    }
    let mut result = summary(&Graph::new(data)?, &selected)?;
    result["inputSha256"] = json!(input_hash);
    result["inputBytes"] = json!(before.len());
    result["format"] = json!(format);
    result["snapshotOrdinal"] = if format == "export" {
        json!(ordinal)
    } else {
        Value::Null
    };
    Ok(result)
}
fn main() {
    if std::env::args().nth(1).as_deref() == Some("--help") {
        println!("{USAGE}");
        return;
    }
    match execute() {
        Ok(value) => println!("{}", value),
        Err(code) => {
            eprintln!("{}", code);
            std::process::exit(2);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn encoded(n: usize, links: &[(u32, u32)]) -> Encoded {
        Encoded {
            version: 3,
            kind: "Inspector".into(),
            nodes: Packed(
                (0..n)
                    .map(|v| {
                        [
                            v as u32,
                            if v == 0 { 0 } else { 1 << v },
                            if v == 0 { 0 } else { 1 },
                            0,
                        ]
                    })
                    .collect(),
            ),
            edges: Packed(links.iter().map(|&(a, b)| [a, b, 0, 0]).collect()),
            classes: vec!["<root>".into(), "Object".into()],
            kinds: vec!["Internal".into()],
            names: vec![],
        }
    }
    fn reachable(g: &Graph, excluded: usize) -> Vec<bool> {
        let mut seen = vec![false; g.data.nodes.0.len()];
        if excluded == 0 {
            return seen;
        }
        seen[0] = true;
        let mut q = vec![0];
        let mut i = 0;
        while i < q.len() {
            let v = q[i];
            i += 1;
            for &e in g.outgoing(v) {
                let w = g.data.edges.0[e as usize][1] as usize;
                if w != excluded && !seen[w] {
                    seen[w] = true;
                    q.push(w);
                }
            }
        }
        seen
    }
    fn check_oracle(g: Graph) {
        let d = dominate(&g).unwrap();
        let live = reachable(&g, usize::MAX);
        for v in 0..g.data.nodes.0.len() {
            let after = reachable(&g, v);
            let expected: u64 = if live[v] {
                (0..live.len())
                    .filter(|&w| live[w] && !after[w])
                    .map(|w| u64::from(g.data.nodes.0[w][1]))
                    .sum()
            } else {
                0
            };
            assert_eq!(d.bytes[v], expected, "node {v}");
        }
    }
    #[test]
    fn cycles_aliases_disconnected() {
        check_oracle(
            Graph::new(encoded(
                8,
                &[
                    (0, 1),
                    (0, 2),
                    (1, 3),
                    (2, 3),
                    (3, 4),
                    (4, 3),
                    (4, 5),
                    (6, 7),
                ],
            ))
            .unwrap(),
        );
    }
    #[test]
    fn independent_random_removal_oracle() {
        let mut seed = 1234567u32;
        for _ in 0..200 {
            let n = 18;
            let mut edges = vec![];
            for a in 0..n {
                for b in 0..n {
                    seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                    if seed.is_multiple_of(11) {
                        edges.push((a, b));
                    }
                }
            }
            check_oracle(Graph::new(encoded(n as usize, &edges)).unwrap());
        }
    }
    #[test]
    fn duplicate_id_refused() {
        let mut g = encoded(3, &[]);
        g.nodes.0[2][0] = 1;
        assert!(matches!(Graph::new(g), Err("duplicate-node-id")));
    }
    #[test]
    fn dangling_edge_refused() {
        assert!(matches!(
            Graph::new(encoded(2, &[(0, 8)])),
            Err("dangling-edge-target")
        ));
    }
    #[test]
    fn unknown_strength_refused() {
        let mut g = encoded(2, &[(0, 1)]);
        g.kinds[0] = "Weak".into();
        assert!(matches!(Graph::new(g), Err("unsupported-edge-kind")));
    }
    #[test]
    fn invalid_flags_refused() {
        let mut g = encoded(2, &[]);
        g.nodes.0[1][3] = 8;
        assert!(matches!(Graph::new(g), Err("invalid-node")));
    }
    #[test]
    fn packed_syntax_bounds() {
        assert!(serde_json::from_str::<Packed<1>>("[0,0,0,0,1,1,1,1]").is_err());
        assert!(serde_json::from_str::<Packed<8>>("[0,0,0]").is_err());
        assert!(serde_json::from_str::<Packed<8>>("[0,-1,0,0]").is_err());
        assert!(serde_json::from_str::<Packed<8>>("[0,1.5,0,0]").is_err());
    }
    #[test]
    fn partition_and_unreachable_counts() {
        let g = Graph::new(encoded(6, &[(0, 1), (0, 2), (1, 3), (2, 3), (3, 4)])).unwrap();
        let result = summary(&g, &[]).unwrap();
        assert_eq!(result["rootReachableEstimateBytes"], 30);
        assert_eq!(result["totalNodeEstimateBytes"], 62);
        assert_eq!(result["unreachableNodes"], 1);
        assert_eq!(result["rootPartitionEstimateBytes"], 30);
        assert_eq!(
            result["rankedEncodedDominators"][0]["encodedDominatedEstimateBytes"],
            24
        );
    }
    #[test]
    fn invalid_edge_extra_and_class_refused() {
        let mut g = encoded(2, &[(0, 1)]);
        g.edges.0[0][3] = 1;
        assert!(matches!(Graph::new(g), Err("invalid-internal-extra")));
        let mut g = encoded(2, &[]);
        g.nodes.0[1][2] = 9;
        assert!(matches!(Graph::new(g), Err("invalid-node")));
    }
    #[test]
    fn selected_union_counts_nested_nodes_once() {
        let g = Graph::new(encoded(4, &[(0, 1), (1, 2), (2, 3)])).unwrap();
        let result = summary(&g, &[Selection { id: 1 }, Selection { id: 2 }]).unwrap();
        assert_eq!(result["selectedDominatedUnion"]["estimateBytes"], 14);
        assert_eq!(result["selectedDominatedUnion"]["nodes"], 3);
        assert_eq!(
            result["selectedNodes"][1]["encodedDominatedEstimateBytes"],
            12
        );
    }
    #[test]
    fn missing_duplicate_root_and_unreachable_selection_rejected() {
        let g = Graph::new(encoded(3, &[(0, 1)])).unwrap();
        for ids in [vec![0], vec![2], vec![99], vec![1, 1]] {
            let selected: Vec<_> = ids.into_iter().map(|id| Selection { id }).collect();
            assert!(summary(&g, &selected).is_err());
        }
    }
    #[test]
    fn root_only_graph_is_valid() {
        let g = Graph::new(encoded(1, &[])).unwrap();
        let result = summary(&g, &[]).unwrap();
        assert_eq!(result["rootReachableNodes"], 1);
        assert_eq!(result["rootPartitionEstimateBytes"], 0);
    }
    #[test]
    fn string_table_cardinality_is_bounded_during_decode() {
        let mut d = serde_json::Deserializer::from_str("[\"a\",\"b\",\"c\"]");
        assert!(bounded::<_, String, 2>(&mut d).is_err());
    }
    #[test]
    fn safe_labels() {
        assert_eq!(class_tag("private-canary"), "Other");
        assert_eq!(property_tag("private-canary"), "other-property");
    }
}
