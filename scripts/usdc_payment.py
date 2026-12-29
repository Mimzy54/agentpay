"""AgentPay real Circle testnet USDC payment.

Buys 5 USDC (Circle testnet issuer) for the payer via a Stellar DEX
path payment strict receive (XLM -> USDC, send max 10 XLM), verifies
the payer USDC balance, then pays the provider 1.25 USDC with memo
"AgentPay demo". Both transactions are verified successful on Horizon
before proof.json is updated. Secrets load from .secrets.json and are
never printed; only hashes and balances are printed.
"""
import json
import os
import sys
import urllib.request
from datetime import datetime, timezone

from stellar_sdk import (
    Asset,
    Keypair,
    Memo,
    Network,
    PathPaymentStrictReceive,
    Payment,
    Server,
    TransactionBuilder,
)

HORIZON = "https://horizon-testnet.stellar.org"
USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"  # Circle, testnet
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
server = Server(HORIZON)
usdc = Asset("USDC", USDC_ISSUER)


def balances(pub):
    acct = server.accounts().account_id(pub).call()
    out = {}
    for b in acct["balances"]:
        code = "XLM" if b["asset_type"] == "native" else b["asset_code"]
        out[code] = b["balance"]
    return out


def verify_tx(tx_hash):
    url = f"{HORIZON}/transactions/{tx_hash}"
    req = urllib.request.Request(url, headers={"User-Agent": "AgentPay-usdc-payment/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        data = json.load(r)
    return bool(data.get("successful")), data.get("ledger")


def submit(kp, op, memo=None):
    acct = server.load_account(kp.public_key)
    tx = TransactionBuilder(acct, Network.TESTNET_NETWORK_PASSPHRASE, base_fee=100)
    tx.append_operation(op)
    if memo:
        tx.add_text_memo(memo)
    tx = tx.set_timeout(60).build()
    tx.sign(kp)
    return server.submit_transaction(tx)["hash"]


def strict_receive_path(dest_amount):
    """Ask Horizon for the current best path; return (source_amount, path_assets)."""
    url = (
        f"{HORIZON}/paths/strict-receive"
        f"?destination_asset_type=credit_alphanum4&destination_asset_code=USDC"
        f"&destination_asset_issuer={USDC_ISSUER}&destination_amount={dest_amount}"
        f"&source_account={payer.public_key}"
    )
    req = urllib.request.Request(url, headers={"User-Agent": "AgentPay-usdc-payment/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        records = json.load(r)["_embedded"]["records"]
    native = [r for r in records if r["source_asset_type"] == "native"]
    if not native:
        return None, None
    best = min(native, key=lambda r: float(r["source_amount"]))
    path = []
    for hop in best.get("path", []):
        if hop["asset_type"] == "native":
            path.append(Asset.native())
        else:
            path.append(Asset(hop["asset_code"], hop["asset_issuer"]))
    return best["source_amount"], path


with open(os.path.join(ROOT, ".secrets.json")) as f:
    secrets = json.load(f)
payer = Keypair.from_secret(secrets["payer_secret"])
provider = Keypair.from_secret(secrets["provider_secret"])

with open(os.path.join(ROOT, "proof.json")) as f:
    proof = json.load(f)
assert payer.public_key == proof["payer"], "payer key does not match proof.json"
assert provider.public_key == proof["provider"], "provider key does not match proof.json"

print("payer balances before:", balances(payer.public_key))
print("provider balances before:", balances(provider.public_key))

# 1) Buy 5 USDC for payer via DEX path payment strict receive (send max 10 XLM).
purchase_hash = None
last_error = None
for attempt, send_max in enumerate(["10", "10"], start=1):
    source_amount, path = strict_receive_path("5")
    print(f"attempt {attempt}: horizon strict-receive source_amount={source_amount} XLM for 5 USDC, path hops={len(path) if path is not None else 'none'}")
    if path is None:
        last_error = "no native-source path returned by Horizon"
        continue
    op = PathPaymentStrictReceive(
        destination=payer.public_key,
        send_asset=Asset.native(),
        send_max=send_max,
        dest_asset=usdc,
        dest_amount="5",
        path=path,
    )
    try:
        purchase_hash = submit(payer, op)
        break
    except Exception as e:  # diagnose once, then retry with fresh path
        detail = ""
        try:
            detail = json.dumps(e.extras) if hasattr(e, "extras") else str(e)
        except Exception:
            detail = str(e)
        print(f"attempt {attempt} failed: {detail[:1000]}")
        last_error = detail

if not purchase_hash:
    print("BLOCKER: path payment failed:", str(last_error)[:1000])
    sys.exit(1)

ok, ledger = verify_tx(purchase_hash)
print(f"usdc_purchase_path_payment: {purchase_hash} successful={ok} ledger={ledger}")
if not ok:
    print("BLOCKER: purchase tx not successful on Horizon")
    sys.exit(1)

payer_bal = balances(payer.public_key)
print("payer balances after purchase:", payer_bal)
if float(payer_bal.get("USDC", "0")) < 5:
    print("BLOCKER: payer USDC balance below 5 after purchase")
    sys.exit(1)

# 2) Pay provider 1.25 USDC with memo.
pay_op = Payment(provider.public_key, usdc, "1.25")
payment_hash = submit(payer, pay_op, memo="AgentPay demo")
ok, ledger = verify_tx(payment_hash)
print(f"demo_payment_1_25_usdc: {payment_hash} successful={ok} ledger={ledger}")
if not ok:
    print("BLOCKER: demo payment tx not successful on Horizon")
    sys.exit(1)

print("payer balances after payment:", balances(payer.public_key))
print("provider balances after payment:", balances(provider.public_key))

# 3) Update proof.json (keep XLM tx record).
proof["transactions"]["usdc_purchase_path_payment"] = purchase_hash
proof["transactions"]["demo_payment_1_25_usdc"] = payment_hash
proof.setdefault("explorer", {})["usdc_purchase_path_payment"] = (
    f"https://stellar.expert/explorer/testnet/tx/{purchase_hash}"
)
proof["explorer"]["demo_payment_1_25_usdc"] = (
    f"https://stellar.expert/explorer/testnet/tx/{payment_hash}"
)
proof["demo_payment"] = {
    "amount": "1.25",
    "asset": "USDC",
    "note": "Real Circle testnet USDC bought via DEX path payment then paid provider.",
}
proof["date"] = datetime.now(timezone.utc).isoformat()
with open(os.path.join(ROOT, "proof.json"), "w") as f:
    json.dump(proof, f, indent=2)
print("proof.json updated")
