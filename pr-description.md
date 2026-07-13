# Upgrade moqtail to draft-16 (moqtail 0.13.1 / moqtail-ts 0.10.1)

## Summary

This branch upgrades all three components — the TypeScript client, the Rust VOD publisher, and the Rust live publisher — from MOQT draft-14 to draft-16 by bumping moqtail to `0.13.1` (Rust) and `0.10.1` (TypeScript) and updating all call sites to the new API.

The live publisher (`apps/moqtail-pub`) was already draft-16 compatible; its changes are limited to dead code removal. The VOD publisher (`apps/publisher`) was not compiling against 0.13.1 and required a full port.

## Protocol API changes (draft-14 → draft-16)

**TypeScript client (`apps/client`)**
- Removed explicit `supportedVersions` from `MOQtailClient.new` — version negotiation is now handled by the WebTransport layer.
- `FetchType.StandAlone` → `FetchType.Standalone`.
- `FetchError` / `SubscribeError` / `PublishError` unified into `RequestError`; updated all error-handling branches accordingly.
- `PublishOk` → `RequestOk` in the inbound-track accept flow; removed the now-unnecessary manual cleanup of subscription alias maps that draft-16 handles internally.
- `onPeerPublishDone` callback is now cleaned up on namespace unwatch.
- Added `earlyDiscardPolicy` (`{ subgroupReceiveTimeout: number }`) as an optional field in `AppSettings` / `appsettings.js`; when present, `setEarlyDiscardPolicy` is called on the MOQ client immediately after connection. Default in `appsettings.js` is 2000 ms.

**Rust VOD publisher (`apps/publisher/src/moq_publisher_client.rs`, `moqpublisher.rs`)**
- `ClientSetup::new` reduced to one argument (setup parameters only).
- Removed `constant::DRAFT_14` and the server-setup version check — `ServerSetup` no longer carries `selected_version`.
- `ControlMessage::PublishNamespaceOk` → `ControlMessage::RequestOk`.
- `SubscribeOk::new_ascending_with_content` → `SubscribeOk::new(request_id, alias, [], [])`.
- `SubgroupHeader::new_with_explicit_id` and `Object::try_from_subgroup` now take `Option<u8>` for publisher priority.
- `FetchObject` is now an enum; construction updated to `FetchObject::Object(FetchObjectPayload { … })`. `serialize` takes a `prev: Option<&FetchObjectContext>` for delta-encoding, threaded through init segment and fragment sequence.

## Dead code removal

**`apps/moqtail-pub`**
- Removed unused imports across `client.rs`, `catalog.rs`, `main.rs`.
- Removed `send_subscribe_error` method and its three dependent imports.
- Removed `validate_cert` struct field; kept as ignored parameter in `Client::new` for call-site compatibility.
- Removed two unreachable `return` statements after infinite loops (catalog and timeline broadcast loops).
- Removed disabled `timeline_producer` module (`TimelineProducer` struct and its `mod` declaration).
- Removed dead protocol model items: `PackagingType::LOC`, `TrackType::Timeline/Catalog`, `TrackData::track_type` trait method, `TrackEvent::InitSegment/Timeline`, `RegisteredToken`, `TimelineRecord::new`, `Timeline::add_record`.
- Removed unused closure capture (`timeline`) in `event_loop`.

**`apps/publisher`**
- Removed `Frag::tfdt` field and `Mp4Index::timescale`/`Mp4Index::delay` fields — populated but never read after indexing.
- Removed unused `validate_cert` local variable.
- Fixed double-reference `.clone()` on `&&Frag` (changed to `*frag`).

## Test plan

- `cargo test -p publisher` — passes with zero warnings.
- `cargo test -p moqtail-pub` — passes with zero warnings.
- End-to-end: start relay with draft-16 support, run VOD publisher against an MP4, confirm client subscribes and plays back. Run live publisher via ffmpeg TCP input and confirm webcam/mic publishing and peer-to-peer playback.
