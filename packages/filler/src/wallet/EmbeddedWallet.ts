import { AztecAddress } from "@aztec/aztec.js/addresses"
import type { AccountWithSecretKey } from "@aztec/aztec.js/account"
import type { AztecNode } from "@aztec/aztec.js/node"
import { getPXEConfig } from "@aztec/pxe/server"
import { SponsoredFPCContract } from "@aztec/noir-contracts.js/SponsoredFPC"
import { createStore } from "@aztec/kv-store/lmdb"
import { getContractInstanceFromInstantiationParams } from "@aztec/stdlib/contract"
import { Fr } from "@aztec/aztec.js/fields"
import { TestWallet } from "@aztec/test-wallet/server"
import { TokenContractArtifact } from "@defi-wonderland/aztec-standards/artifacts/Token.js"
import path from "path"
import { promises as fs } from "fs"

import type { AztecChainConfig } from "../config.js"
import { getAztecNode } from "../utils/aztec.js"
import logger from "../utils/logger.js"
import { AztecGateway7683ContractArtifact } from "@substancelabs/aztec-gateway-7683"

const SPONSORED_FPC_SALT = new Fr(0)

const getSponsoredFPCInstance = async () => {
  return await getContractInstanceFromInstantiationParams(SponsoredFPCContract.artifact, {
    salt: SPONSORED_FPC_SALT,
  })
}

// Use a class that wraps TestWallet instead of extending it
export class EmbeddedWallet {
  private _wallet: TestWallet
  public gatewayAddress: AztecAddress
  public tokenAddresses: AztecAddress[]
  public fillerAccount: AccountWithSecretKey
  private _aztecNode: AztecNode

  private constructor(
    wallet: TestWallet,
    aztecNode: AztecNode,
    gatewayAddress: AztecAddress,
    tokenAddresses: AztecAddress[],
    fillerAccount: AccountWithSecretKey,
  ) {
    this._wallet = wallet
    this._aztecNode = aztecNode
    this.gatewayAddress = gatewayAddress
    this.tokenAddresses = tokenAddresses
    this.fillerAccount = fillerAccount
  }

  static async create(
    chainConfig: AztecChainConfig,
    storeName: string,
    useSponsoredFPC: boolean = true,
  ): Promise<EmbeddedWallet> {
    const aztecNode = getAztecNode()

    const fullConfig = {
      ...getPXEConfig(),
      l1Contracts: await aztecNode.getL1ContractAddresses(),
      proverEnabled: process.env.AZTEC_PROVER_ENABLED === "true",
    }

    const dataDirectory = "storePath"
    const storePath = path.join(dataDirectory, storeName)

    try {
      await fs.rm(storePath, { recursive: true, force: true })
    } catch (e) {
      logger.warn(`Could not remove existing store at ${storePath}: ${e instanceof Error ? e.message : e}`)
    }

    const store = await createStore(storeName, {
      dataDirectory,
      dataStoreMapSizeKb: 1e7,
    })

    // Create TestWallet instance
    const testWallet = await TestWallet.create(aztecNode, fullConfig, { store, useLogSuffix: true })

    // Register SponsoredFPC
    if (useSponsoredFPC) {
      const fpcInstance = await getSponsoredFPCInstance()
      await testWallet.registerContract(fpcInstance, SponsoredFPCContract.artifact)
      logger.info(`[${storeName}] - Registered SponsoredFPC at ${fpcInstance.address.toString()}`)
    }

    // Create filler account
    const secret = Fr.fromHexString(process.env.AZTEC_SECRET_KEY as string)
    const salt = Fr.fromHexString(process.env.AZTEC_SALT as string)
    const accountContract = await testWallet.createSchnorrAccount(secret, salt)
    const fillerAccount = await accountContract.getAccount()
    logger.info(`[${storeName}] - Created filler account at ${fillerAccount.getAddress().toString()}`)

    // Register gateway contract
    const gatewayAddress = AztecAddress.fromString(chainConfig.gateway)
    const gatewayInstance = await aztecNode.getContract(gatewayAddress)
    if (!gatewayInstance) {
      throw new Error(`Gateway contract not found at ${gatewayAddress.toString()}`)
    }
    await testWallet.registerContract(gatewayInstance, AztecGateway7683ContractArtifact)
    logger.info(`[${storeName}] - Registered gateway contract at ${chainConfig.gateway}`)

    // Register token contracts
    const tokenAddresses: AztecAddress[] = []
    for (const token of chainConfig.tokens) {
      const tokenAddress = AztecAddress.fromString(token.address)
      const tokenInstance = await aztecNode.getContract(tokenAddress)
      if (!tokenInstance) {
        logger.warn(`[${storeName}] - Token contract not found at ${token.address}, skipping`)
        continue
      }
      await testWallet.registerContract(tokenInstance, TokenContractArtifact)
      tokenAddresses.push(tokenAddress)
      logger.info(`[${storeName}] - Registered token contract at ${token.address}`)
    }

    return new EmbeddedWallet(testWallet, aztecNode, gatewayAddress, tokenAddresses, fillerAccount)
  }

  getAztecNode(): AztecNode {
    return this._aztecNode
  }

  // Convenience method to get filler address
  getAddress(): AztecAddress {
    return this.fillerAccount.getAddress()
  }

  // Delegate TestWallet methods
  async createAuthWit(from: AztecAddress, intent: any): Promise<any> {
    return this._wallet.createAuthWit(from, intent)
  }

  async setPublicAuthWit(from: AztecAddress, intent: any, authorized: boolean): Promise<any> {
    return this._wallet.setPublicAuthWit(from, intent, authorized)
  }

  async registerContract(instance: any, artifact?: any): Promise<any> {
    return this._wallet.registerContract(instance, artifact)
  }

  async registerSender(address: AztecAddress): Promise<AztecAddress> {
    return this._wallet.registerSender(address)
  }

  // Get the underlying wallet if needed for Wallet interface
  getWallet(): TestWallet {
    return this._wallet
  }
}
