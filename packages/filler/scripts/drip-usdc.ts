import { createAztecNodeClient, waitForNode, type AztecNode } from "@aztec/aztec.js/node"
import { AztecAddress } from "@aztec/aztec.js/addresses"
import { Fr } from "@aztec/aztec.js/fields"
import { createStore } from "@aztec/kv-store/lmdb"
import { getPXEConfig, createPXE } from "@aztec/pxe/server"
import { TestWallet } from "@aztec/test-wallet/server"
import { SponsoredFeePaymentMethod } from "@aztec/aztec.js/fee"
import { getContractInstanceFromInstantiationParams } from "@aztec/stdlib/contract"
import { SponsoredFPCContract } from "@aztec/noir-contracts.js/SponsoredFPC"
import { TokenContract, TokenContractArtifact } from "@defi-wonderland/aztec-standards/artifacts/Token.js"
import { DripperContract, DripperContractArtifact } from "@defi-wonderland/aztec-standards/artifacts/Dripper.js"
import { promises as fs } from "fs"
import path from "path"
import "dotenv/config"

const AZTEC_RPC_URL = process.env.AZTEC_RPC_URL || "https://next.devnet.aztec-labs.com"
const AZTEC_SECRET_KEY =
  process.env.AZTEC_SECRET_KEY || "0x0000000000000000000000000000000000000000000000000000000000001337"
const AZTEC_SALT = process.env.AZTEC_SALT || "0x0000000000000000000000000000000000000000000000000000000000000539"
const USDC_ADDRESS = process.env.AZTEC_USDC_ADDRESS
const DRIPPER_ADDRESS = process.env.AZTEC_USDC_DRIPPER_ADDRESS || process.env.AZTEC_DRIPPER_ADDRESS

// Amount to drip: 10000 USDC (6 decimals)
const DRIP_AMOUNT = 10000n * 10n ** 6n

// Initialize PXE
async function initPxe(storeName: string, aztecNode: AztecNode) {
  const fullConfig = {
    ...getPXEConfig(),
    l1Contracts: await aztecNode.getL1ContractAddresses(),
    proverEnabled: process.env.AZTEC_PROVER_ENABLED === "true",
  }

  const dataDirectory = "drip-store"
  const storePath = path.join(dataDirectory, storeName)

  try {
    await fs.rm(storePath, { recursive: true, force: true })
  } catch (e) {
    // Ignore
  }

  const store = await createStore(storeName, {
    dataDirectory,
    dataStoreMapSizeKb: 1e7,
  })

  return await createPXE(aztecNode, fullConfig, { store, useLogSuffix: true })
}

// Get SponsoredFPC instance
async function getSponsoredFPCInstance() {
  return await getContractInstanceFromInstantiationParams(SponsoredFPCContract.artifact, {
    salt: new Fr(0),
  })
}

async function main() {
  if (!USDC_ADDRESS) {
    throw new Error("AZTEC_USDC_ADDRESS environment variable is required")
  }
  if (!DRIPPER_ADDRESS) {
    throw new Error("AZTEC_USDC_DRIPPER_ADDRESS or AZTEC_DRIPPER_ADDRESS environment variable is required")
  }

  console.log("=== Drip USDC to Private Balance ===\n")

  // 1. Connect to Aztec node
  console.log(`Connecting to Aztec node at ${AZTEC_RPC_URL}...`)
  const aztecNode = createAztecNodeClient(AZTEC_RPC_URL)
  await waitForNode(aztecNode)
  const nodeInfo = await aztecNode.getNodeInfo()
  console.log(`Connected! Chain ID: ${nodeInfo.l1ChainId}, Block: ${await aztecNode.getBlockNumber()}\n`)

  // 2. Initialize PXE and TestWallet
  console.log("Initializing PXE and wallet...")
  const pxe = await initPxe("drip-pxe", aztecNode)
  const wallet = await TestWallet.create(aztecNode, {
    l1Contracts: await aztecNode.getL1ContractAddresses(),
    proverEnabled: process.env.AZTEC_PROVER_ENABLED === "true",
  })

  // 3. Register SponsoredFPC
  const fpcInstance = await getSponsoredFPCInstance()
  await wallet.registerContract(fpcInstance, SponsoredFPCContract.artifact)
  const paymentMethod = new SponsoredFeePaymentMethod(fpcInstance.address)
  console.log(`Registered SponsoredFPC at ${fpcInstance.address}\n`)

  // 4. Create user account
  const secret = Fr.fromHexString(AZTEC_SECRET_KEY)
  const salt = Fr.fromHexString(AZTEC_SALT)
  const accountContract = await wallet.createSchnorrAccount(secret, salt)
  const user = await accountContract.getAccount()
  const userAddress = user.getAddress()
  console.log(`User account: ${userAddress}\n`)

  // 5. Register token contract
  const tokenAddress = AztecAddress.fromString(USDC_ADDRESS)
  const tokenInstance = await aztecNode.getContract(tokenAddress)
  if (!tokenInstance) throw new Error("USDC Token contract not found on chain")
  await wallet.registerContract(tokenInstance, TokenContractArtifact)
  console.log(`Registered USDC Token at ${USDC_ADDRESS}`)

  // 6. Register Dripper contract
  const dripperAddress = AztecAddress.fromString(DRIPPER_ADDRESS)
  const dripperInstance = await aztecNode.getContract(dripperAddress)
  if (!dripperInstance) throw new Error("Dripper contract not found on chain")
  await wallet.registerContract(dripperInstance, DripperContractArtifact)
  console.log(`Registered Dripper at ${DRIPPER_ADDRESS}\n`)

  // 7. Get contracts
  const token = await TokenContract.at(tokenAddress, wallet)
  const dripper = await DripperContract.at(dripperAddress, wallet)

  // 8. Check current balances
  const publicBalance = await token.methods.balance_of_public(userAddress).simulate({ from: userAddress })
  const privateBalance = await token.methods.balance_of_private(userAddress).simulate({ from: userAddress })
  console.log(`Current USDC Balance:`)
  console.log(`  Public: ${Number(publicBalance) / 1e6} USDC`)
  console.log(`  Private: ${Number(privateBalance) / 1e6} USDC\n`)

  // 9. Drip to public using the Dripper
  console.log(`Dripping ${Number(DRIP_AMOUNT) / 1e6} USDC to public balance via Dripper...`)

  const txPublic = await dripper.methods
    .drip_to_public(tokenAddress, DRIP_AMOUNT)
    .send({ from: userAddress, fee: { paymentMethod } })

  console.log(`Transaction sent: ${txPublic.getTxHash()}`)
  console.log("Waiting for confirmation...")

  const receiptPublic = await txPublic.wait({ timeout: 180000 })
  console.log(`\n✓ Public drip completed successfully!`)
  console.log(`  TX Hash: ${receiptPublic.txHash}`)
  console.log(`  Block: ${receiptPublic.blockNumber}`)

  // 10. Drip to private using the Dripper
  console.log(`\nDripping ${Number(DRIP_AMOUNT) / 1e6} USDC to private balance via Dripper...`)

  /**
  const txPrivate = await dripper.methods
    .drip_to_private(tokenAddress, DRIP_AMOUNT)
    .send({ from: userAddress, fee: { paymentMethod } })

  console.log(`Transaction sent: ${txPrivate.getTxHash()}`)
  console.log("Waiting for confirmation...")

  const receiptPrivate = await txPrivate.wait({ timeout: 180000 })
  console.log(`\n✓ Private drip completed successfully!`)
  console.log(`  TX Hash: ${receiptPrivate.txHash}`)
  console.log(`  Block: ${receiptPrivate.blockNumber}`)
*/
  // 11. Check new balances
  const newPublicBalance = await token.methods.balance_of_public(userAddress).simulate({ from: userAddress })
  const newPrivateBalance = await token.methods.balance_of_private(userAddress).simulate({ from: userAddress })
  console.log(`\nNew USDC Balance:`)
  console.log(`  Public: ${Number(newPublicBalance) / 1e6} USDC`)
  console.log(`  Private: ${Number(newPrivateBalance) / 1e6} USDC`)
}

main().catch((err) => {
  console.error("Error:", err)
  process.exit(1)
})
