use pivan_domain::frontend_recovery::{CockpitPanel, FilesSubtab, SidebarView};
use serde::Serialize;

struct EnumTokens<'a>(&'a mut &'static [&'static str]);

impl<'de> serde::Deserializer<'de> for EnumTokens<'_> {
    type Error = serde::de::value::Error;

    fn deserialize_enum<V: serde::de::Visitor<'de>>(
        self,
        _: &'static str,
        variants: &'static [&'static str],
        _: V,
    ) -> Result<V::Value, Self::Error> {
        *self.0 = variants;
        Err(serde::de::Error::custom("captured enum tokens"))
    }

    fn deserialize_any<V: serde::de::Visitor<'de>>(self, _: V) -> Result<V::Value, Self::Error> {
        Err(serde::de::Error::custom("expected a tagged recovery enum"))
    }

    serde::forward_to_deserialize_any! {
        bool i8 i16 i32 i64 u8 u16 u32 u64 f32 f64 char str string bytes byte_buf option unit
        unit_struct newtype_struct seq tuple tuple_struct map struct identifier ignored_any
    }
}

#[test]
fn accepts_exactly_the_shared_frontend_recovery_wire_tokens() {
    let fixture: serde_json::Value = serde_json::from_str(include_str!(
        "../../test-fixtures/frontend_recovery_tabs.json"
    ))
    .unwrap();
    fn check<T: serde::de::DeserializeOwned + Serialize>(fixture: &serde_json::Value, field: &str) {
        let mut variants: &[&str] = &[];
        assert!(T::deserialize(EnumTokens(&mut variants)).is_err());
        let mut variants = variants.to_vec();
        variants.sort_unstable();
        let mut expected = serde_json::from_value::<Vec<String>>(fixture[field].clone()).unwrap();
        expected.sort_unstable();
        assert_eq!(variants, expected, "{field}");
        for token in expected {
            let value = serde_json::json!(token);
            let tab = serde_json::from_value::<T>(value.clone()).unwrap();
            assert_eq!(serde_json::to_value(tab).unwrap(), value, "{field}");
        }
        assert!(serde_json::from_value::<T>(serde_json::json!("not-a-tab")).is_err());
    }
    check::<SidebarView>(&fixture, "sidebarView");
    check::<FilesSubtab>(&fixture, "filesSubtab");
    check::<CockpitPanel>(&fixture, "cockpitPanel");
}
