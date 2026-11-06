"""Frozen unbound-attempt captures stay conservative at legacy proof readers.

No repository transfer or attempt identity is inferred to satisfy an old oracle;
ordinary background task-alarm counts are intentionally no longer a contract.
"""
import json
from unittest.mock import patch

import test_rh_kanban_remote_ci as remote
from fixtures import incremental_repair_cohort as cohort, real_ci_incidents

mod = remote.mod


def test_four_legacy_contracts_retain_unbound_attempts_without_packet_writes(tmp_path):
    tasks = cohort.setup(tmp_path)
    responses = cohort.load()["responses"]
    with patch.object(mod, "gh_json", side_effect=lambda args: real_ci_incidents.query(args, responses)):
        for task in tasks.values():
            path = task / "kanban.json"
            before = path.read_bytes()
            metadata = json.loads(before)
            for request in metadata["remoteCi"]["activeRequests"]:
                action, updated, _ = mod.observe_request(request, history=metadata["remoteCi"]["runHistory"])
                assert action != "success-cleared" and updated["state"] == "failed"
                assert "attempt" in updated["lastObservation"]["error"]
                assert not mod.retained_contract_passed(metadata, request, require_job_coverage=True)
                assert not mod.upsert_request(path, request)["changed"]
            assert path.read_bytes() == before
