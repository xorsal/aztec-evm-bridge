# Running the Filler

This guide explains how to configure and operate the filler so it can automatically pick up `Open` events on the EVM L2 (Base Sepolia) and Aztec, fill them, and forward settlements.

## Prerequisites

- Node.js (use the version from `.nvmrc`) and Yarn installed locally.
- Access to the Aztec sandbox (via `aztec start sandbox`) or a remote Aztec node.
- A funded EVM L2 (Base Sepolia) account with the tokens the filler will spend.
- A funded Aztec account with the tokens the filler will spend for EVM→Aztec fills.
- EVM L2 RPC endpoints that support filter-based log queries (`eth_newFilter` / contract event filters). Some public RPCs disable this; use an archive-capable provider that allows `createContractEventFilter`.
- The gateway contracts deployed and the addresses recorded (see the bridge repository instructions).
- MongoDB running and reachable.

## Install Dependencies

```bash
cd packages/filler
yarn install
```

## Environment Configuration

Copy the provided template and edit it with your values:

```bash
cp .env.example .env
# open .env and populate each variable
```

### Required Environment Variables

| Variable | Purpose |
| --- | --- |
| `MONGO_DB_URI` | MongoDB connection string (e.g., `mongodb://localhost:27017`). |
| `MONGO_DB_NAME` | MongoDB database name (default: `filler`). |
| `MONGO_DB_USER` | MongoDB username (optional). |
| `MONGO_DB_PASSWORD` | MongoDB password (optional). |
| `MONGO_DB_AUTH_SOURCE` | MongoDB auth source (optional). |
| `AZTEC_RPC_URL` | URL of the Aztec node or sandbox PXE (`http://localhost:8080` for sandbox). |
| `AZTEC_SECRET_KEY` | Hex secret key for the Aztec filler account. |
| `AZTEC_SALT` | Hex salt for the Aztec filler account. |
| `PK_EVM` | EVM L2 (Base Sepolia) private key to fill orders on the EVM side. |
| `EVM_L2_RPC_URL` | RPC endpoint for the EVM L2 (Base Sepolia). |
| `EVM_L2_CHAIN_ID` | Chain ID for EVM L2 (e.g., `84532` for Base Sepolia). |
| `FORWARDER_RPC_URL` | RPC endpoint for the L1 chain that hosts the forwarder contract. |
| `FORWARDER_CHAIN_ID` | Chain ID for the forwarder chain (e.g., `11155111` for Sepolia). |
| `BEACON_API_URL` | Beacon chain API URL for settlement proofs. |
| `AZTEC_GATEWAY_ADDRESS` | Deployed Aztec gateway contract address. |
| `L2_EVM_GATEWAY_ADDRESS` | Deployed EVM L2 gateway contract address. |
| `FORWARDER_ADDRESS` | Deployed forwarder contract address on L1. |
| `EVM_TEST_TOKEN_ADDRESS` | EVM token address the filler will use for fills. |
| `AZTEC_WETH_ADDRESS` | Aztec WETH token address (optional). |
| `AZTEC_USDC_ADDRESS` | Aztec USDC token address (optional). |

### Optional Environment Variables

| Variable | Purpose | Default |
| --- | --- | --- |
| `BASE_SEPOLIA_RPC_URL` | Override Base Sepolia RPC URL. | Public RPC |
| `EVM_WATCH_INTERVAL_TIME_MS` | Polling interval for EVM events (ms). | - |
| `AZTEC_WATCH_INTERVAL_TIME_MS` | Polling interval for Aztec events (ms). | - |
| `BALANCE_CHECK_INTERVAL_MS` | Interval for balance monitoring (ms). | `60000` |
| `AZTEC_PROVER_ENABLED` | Enable Aztec prover. | `false` |
| `OP_STACK_ANCHOR_REGISTRY_ADDRESS` | OP Stack anchor registry for L2 settlements. | - |
| `AZTEC_ROLLUP_CONTRACT_L1_ADDRESS` | Aztec rollup contract on L1 for settlement proofs. | - |
| `AZTEC_SANDBOX` | Set to `true` when running against the sandbox. | `false` |

## Build and Run

1. Start MongoDB:
   ```bash
   yarn mongo:start
   ```

2. Compile the TypeScript sources:
   ```bash
   yarn build
   ```

3. Start the filler:
   ```bash
   yarn start
   ```

   Or for development with hot reload:
   ```bash
   yarn dev
   ```

The filler will bootstrap a PXE instance, register the necessary contracts, and start two watchers:
- **BaseSepoliaWatcher** scans the L2 gateway for `Open` events to fill Aztec-destined orders.
- **AztecWatcher** scans the Aztec gateway for orders that need to be filled on Base Sepolia.

Log messages state the block ranges queried and list each order ID as it is processed. All processed orders are stored in MongoDB under the `orders` collection.

## Funding the Filler

The filler needs token balances on both chains to fill orders:

### Aztec Side (for EVM → Aztec fills)

Use the drip scripts to mint tokens to your filler account:

```bash
# Drip USDC
NODE_NO_WARNINGS=1 node --loader ts-node/esm scripts/drip-usdc.ts

# Drip WETH
NODE_NO_WARNINGS=1 node --loader ts-node/esm scripts/drip-weth.ts
```

### EVM Side (for Aztec → EVM fills)

Mint tokens to your filler's EVM address and approve the gateway:

```bash
# Get filler address
cast wallet address $PK_EVM

# Mint tokens
cast send <TOKEN_ADDRESS> "mint(address,uint256)" <FILLER_ADDRESS> 1000000000000000000000 \
  --rpc-url https://sepolia.base.org --private-key $PK_EVM

# Approve gateway to spend tokens
cast send <TOKEN_ADDRESS> "approve(address,uint256)" <L2_EVM_GATEWAY_ADDRESS> \
  0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff \
  --rpc-url https://sepolia.base.org --private-key $PK_EVM
```

## Sandbox Considerations

When working with `aztec start sandbox`:

- Make sure the sandbox wallet has enough Aztec tokens; use the provided drip scripts.
- Set `AZTEC_SANDBOX=true` in `.env` to allow settlement forwarding without querying the non-existent L1 rollup contract.
- With `AZTEC_SANDBOX=true` the filler **skips the L2 settlement forwarding step entirely**. Orders are marked as settled in the database so the flow continues, but **no `settle` transaction is sent to the EVM gateway**. This is expected in sandbox mode.
- There is no L2→L1 messaging bridge in the sandbox, so transactions like `forwardSettleToL2` will always fail if attempted. The filler's sandbox mode avoids calling them.
- The PXE is launched locally by the filler. Remove the store directories if you need a clean state between runs.

## Troubleshooting

- **Watcher logs show no events:** Confirm RPC URLs and block ranges; ensure the gateway contracts emit the `Open` events by checking the explorer or using `cast logs`.
- **`getProvenBlockNumber` errors:** Set `AZTEC_SANDBOX=true` when using the sandbox. On testnet, verify `AZTEC_ROLLUP_CONTRACT_L1_ADDRESS` is correct.
- **Insufficient funds / `ERC20InsufficientBalance`:** Make sure the filler account holds enough tokens on the destination chain. For EVM→Aztec fills, fund the Aztec account. For Aztec→EVM fills, fund the EVM account.
- **Token not supported:** Ensure the token address in the order matches one configured in `config.ts` via env vars (`EVM_TEST_TOKEN_ADDRESS`, `AZTEC_WETH_ADDRESS`, `AZTEC_USDC_ADDRESS`).
- **PXE already processing jobs:** This is normal when the filler submits transactions back-to-back; it queues them until earlier jobs finish.

With the environment configured and the filler running, both cross-chain directions can be exercised using the provided scripts or your own workflow.
