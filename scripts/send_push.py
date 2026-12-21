"""Send FCM notifications for newly collected Jobboard postings.

Required environment variable:
  FIREBASE_SERVICE_ACCOUNT_JSON: service-account JSON stored as a GitHub Actions secret.
The first run stores a baseline and deliberately sends no bulk notification.
"""
import json
import os
from pathlib import Path

import firebase_admin
from firebase_admin import credentials, firestore, messaging

ROOT = Path(__file__).resolve().parents[1]
DATA_FILE = ROOT / "site" / "data.json"
SITE_URL = "https://wgmlowg.github.io/jobboard/"


def main():
    raw = os.environ.get("FIREBASE_SERVICE_ACCOUNT_JSON", "").strip()
    if not raw:
        print("FIREBASE_SERVICE_ACCOUNT_JSON is not configured; skipping push notifications.")
        return

    try:
        service_account = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise SystemExit("FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.") from exc

    with DATA_FILE.open(encoding="utf-8") as handle:
        payload = json.load(handle)
    items = payload.get("items") or []
    current = {str(item.get("id")): item for item in items if item.get("id") is not None}

    if not firebase_admin._apps:
        firebase_admin.initialize_app(credentials.Certificate(service_account))
    db = firestore.client()
    state_ref = db.collection("system").document("jobboard-push-state")
    state = state_ref.get()

    if not state.exists:
        state_ref.set({"known_ids": list(current), "initialized": True})
        print(f"Push baseline initialized with {len(current)} existing postings; no notifications sent.")
        return

    known = set(str(x) for x in (state.to_dict() or {}).get("known_ids", []))
    new_items = [item for key, item in current.items() if key not in known]
    if not new_items:
        print("No newly collected postings.")
        return

    token_docs = list(db.collection_group("tokens").stream())
    tokens = []
    for doc in token_docs:
        value = doc.to_dict() or {}
        token = value.get("token")
        if token:
            tokens.append((token, doc.reference))

    if not tokens:
        state_ref.set({"known_ids": list(current), "initialized": True}, merge=True)
        print(f"{len(new_items)} new postings found, but no subscribed devices; saved baseline.")
        return

    # 한 번에 많이 올라오면 알림이 쏟아지지 않게 1개로 묶음
    notes = []
    if len(new_items) > 3:
        orgs = []
        for item in new_items:
            o = str(item.get("org") or "").replace("(주)", "").strip()
            if o and o not in orgs:
                orgs.append(o)
        more = f" 외 {len(orgs) - 3}곳" if len(orgs) > 3 else ""
        notes.append(("new-batch", SITE_URL, f"새 채용공고 {len(new_items)}건", "·".join(orgs[:3]) + more))
    else:
        for item in new_items:
            job_id = str(item.get("id", ""))
            org = str(item.get("org") or "공공기관")
            notes.append((job_id, f"{SITE_URL}?job={job_id}", f"새 채용공고 · {org}", str(item.get("title") or "새 채용공고")))

    sent = 0
    stale_refs = []
    for job_id, url, head, body in notes:
        for offset in range(0, len(tokens), 500):
            batch = tokens[offset:offset + 500]
            message = messaging.MulticastMessage(
                tokens=[token for token, _ in batch],
                data={
                    "jobId": job_id,
                    "url": url,
                    "title": head[:100],
                    "body": body[:180],
                },
                webpush=messaging.WebpushConfig(
                    headers={"Urgency": "high"},
                ),
            )
            response = messaging.send_each_for_multicast(message)
            sent += response.success_count
            for index, result in enumerate(response.responses):
                if not result.success and isinstance(
                        result.exception, (messaging.UnregisteredError, messaging.SenderIdMismatchError)):
                    stale_refs.append(batch[index][1])
        print(f"Notification {job_id}: device delivery attempts complete.")

    for ref in stale_refs:
        ref.delete()

    # Mark only after all send attempts complete; failed job runs can be retried.
    state_ref.set({"known_ids": list(current), "initialized": True}, merge=True)
    print(f"New postings: {len(new_items)}; successful device deliveries: {sent}; stale tokens removed: {len(stale_refs)}.")


if __name__ == "__main__":
    main()
