use std::collections::BTreeMap;

use rsauth::vault::{Access, Keys, RetiredKey};

pub fn record_keys(
    current: Keys,
    access: Access,
    retired: &[RetiredKey],
) -> Result<BTreeMap<String, Keys>, String> {
    // Copilot cannot re-encrypt records or see the browser’s completion state.
    if access == Access::EndToEnd {
        return Ok(BTreeMap::from([(current.kid().to_string(), current)]));
    }
    let mut keys = BTreeMap::new();
    let mut current = current;
    loop {
        let kid = current.kid().to_string();
        let older = retired
            .iter()
            .find(|past| past.next_kid.as_deref() == Some(&kid))
            .map(|past| current.open_retired(past))
            .transpose()
            .map_err(|_| "Invalid Habits key history.")?;
        if keys.insert(kid, current).is_some() {
            return Err("Invalid Habits key history.".into());
        }
        match older {
            Some(older) => current = older,
            None => return Ok(keys),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rsauth::vault::{Current, Identity, KeyRing, RecoveryKey, State, Trust, new_id};

    #[test]
    fn only_server_open_accounts_read_retired_keys() {
        let mut bytes = (0..=255).cycle();
        let mut fill = |out: &mut [u8]| {
            for byte in out {
                *byte = bytes.next().unwrap();
            }
        };
        let account = new_id(&mut fill);
        let identity = Identity::generate(&mut fill, &account).unwrap();
        let old = Keys::generate(&mut fill);
        let next = Keys::generate(&mut fill);
        let recovery = RecoveryKey::new([2; 32]);
        let slot_id = new_id(&mut fill);
        let mut slots =
            |keys: &Keys| vec![keys.recovery(&mut fill, &slot_id, "", &recovery).unwrap()];
        let initial = slots(&old);
        let replacement = slots(&next);
        let header = old
            .create(&mut fill, &identity, initial, None, 1)
            .unwrap()
            .header();
        let (rotation, _) = next
            .rotate(
                &mut fill,
                Current {
                    keys: &old,
                    header: &header,
                    seen: Some(1),
                },
                replacement,
                State {
                    identity: &identity,
                    trust: &Trust::new(),
                    revision: 1,
                },
                &KeyRing::new(),
                None,
            )
            .unwrap();
        let retired = [RetiredKey {
            kid: header.kid.clone(),
            epoch: rotation.epoch,
            next_kid: Some(rotation.kid.clone()),
            seal: Some(rotation.retired_seal),
            wrap: Some(rotation.retired_wrap),
        }];
        let shared = record_keys(next.clone(), Access::Server, &retired).unwrap();
        assert!(shared.contains_key(&header.kid));
        let private = record_keys(next, Access::EndToEnd, &retired).unwrap();
        assert!(private.contains_key(&rotation.kid));
        assert!(!private.contains_key(&header.kid));
    }
}
