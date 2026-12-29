"""AgentPay real Stellar testnet proof.

Creates two friendbot-funded testnet accounts (payer + sample provider),
opens Circle testnet USDC trustlines on both, then pays 1.25 XLM payer ->
provider. Testnet USDC itself needs Circle's captcha faucet, so the settled
demo payment is XLM and is labelled as such everywhere. Secrets stay in
.secrets.json (gitignored, mode 600) and are never printed.
"""
import json, os, stat, urllib.request
from datetime import datetime, timezone
from stellar_sdk import Asset, Keypair, Network, Server, TransactionBuilder

HORIZON = "https://horizon-testnet.stellar.org"
USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"  # Circle, testnet
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
server = Server(HORIZON)

def friendbot(pub):
    req = urllib.request.Request(f"https://friendbot.stellar.org?addr={pub}",
                                 headers={"User-Agent": "AgentPay-testnet-proof/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)["hash"]

def submit(kp, ops):
    acct = server.load_account(kp.public_key)
    tx = TransactionBuilder(acct, Network.TESTNET_NETWORK_PASSPHRASE, base_fee=100)
    for op in ops:
        tx.append_operation(op)
    tx = tx.set_timeout(60).build()
    tx.sign(kp)
    return server.submit_transaction(tx)["hash"]

from stellar_sdk import ChangeTrust, Payment
payer, provider = Keypair.random(), Keypair.random()
proof = {"network": "Stellar testnet", "date": datetime.now(timezone.utc).isoformat(),
         "payer": payer.public_key, "provider": provider.public_key,
         "usdc_issuer_testnet": USDC_ISSUER, "transactions": {}}
proof["transactions"]["fund_payer"] = friendbot(payer.public_key)
proof["transactions"]["fund_provider"] = friendbot(provider.public_key)
usdc = Asset("USDC", USDC_ISSUER)
proof["transactions"]["usdc_trustline_payer"] = submit(payer, [ChangeTrust(usdc)])
proof["transactions"]["usdc_trustline_provider"] = submit(provider, [ChangeTrust(usdc)])
proof["transactions"]["demo_payment_1_25_xlm"] = submit(
    payer, [Payment(provider.public_key, Asset.native(), "1.25")])
proof["demo_payment"] = {"amount": "1.25", "asset": "XLM",
    "note": "Settled testnet demo payment. USDC trustlines are open on both accounts; "
            "testnet USDC funding needs Circle's captcha faucet, so no USDC moved."}
for name, h in proof["transactions"].items():
    proof.setdefault("explorer", {})[name] = f"https://stellar.expert/explorer/testnet/tx/{h}"
with open(os.path.join(ROOT, "proof.json"), "w") as f:
    json.dump(proof, f, indent=2)
sec = os.path.join(ROOT, ".secrets.json")
with open(sec, "w") as f:
    json.dump({"payer_secret": payer.secret, "provider_secret": provider.secret}, f)
os.chmod(sec, stat.S_IRUSR | stat.S_IWUSR)
print(json.dumps(proof, indent=2))
