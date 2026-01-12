import { baseSepolia } from "viem/chains"
import type { Chain } from "viem"

export enum ChainConfigType {
  EVM = "evm",
  AZTEC = "aztec",
}

export interface TokenConfig {
  name: string
  symbol: string
  decimals: number
  address: string
}

export interface BaseChainConfig {
  id: number | string
  name: string
  rpcUrl: string
  tokens: TokenConfig[]
}

export interface EvmChainConfig extends BaseChainConfig {
  type: ChainConfigType.EVM
  chain: Chain
  gateway: `0x${string}`
}

export interface AztecChainConfig extends BaseChainConfig {
  type: ChainConfigType.AZTEC
  gateway: `0x${string}`
}

export type ChainConfig = EvmChainConfig | AztecChainConfig

export interface FillerConfig {
  chains: { aztec: AztecChainConfig } & Record<string, ChainConfig>
  balanceCheckIntervalMs: number
}

export const config: FillerConfig = {
  chains: {
    baseSepolia: {
      type: ChainConfigType.EVM,
      id: baseSepolia.id,
      name: baseSepolia.name,
      rpcUrl: process.env.BASE_SEPOLIA_RPC_URL || baseSepolia.rpcUrls.default.http[0],
      chain: baseSepolia,
      gateway: process.env.L2_EVM_GATEWAY_ADDRESS as `0x${string}`,
      tokens: [
        {
          name: "Test WETH",
          symbol: "TWETH",
          decimals: 18,
          address: process.env.EVM_TEST_TOKEN_ADDRESS!,
        },
      ],
    },
    aztec: {
      type: ChainConfigType.AZTEC,
      id: "999999",
      name: "Aztec",
      rpcUrl: process.env.AZTEC_RPC_URL || "https://next.devnet.aztec-labs.com",
      gateway: process.env.AZTEC_GATEWAY_ADDRESS as `0x${string}`,
      tokens: [
        {
          name: "Wrapped Ether",
          symbol: "WETH",
          decimals: 18,
          address: process.env.AZTEC_WETH_ADDRESS!,
        },
        {
          name: "USDC",
          symbol: "USDC",
          decimals: 6,
          address: process.env.AZTEC_USDC_ADDRESS!,
        },
      ],
    },
  },
  balanceCheckIntervalMs: Number(process.env.BALANCE_CHECK_INTERVAL_MS) || 60000,
}

export const isEvmChainConfig = (config: ChainConfig): config is EvmChainConfig => {
  return config.type === ChainConfigType.EVM
}

export const isAztecChainConfig = (config: ChainConfig): config is AztecChainConfig => {
  return config.type === ChainConfigType.AZTEC
}

export const getChainConfig = <T extends ChainConfig = ChainConfig>(name: string): T => {
  const chain = Object.values(config.chains).find((c) => c.name.toLowerCase() === name.toLowerCase()) as T
  if (!chain) {
    throw new Error(`Chain config not found for chain name: ${name}`)
  }
  return chain
}

export const isTokenSupported = (chainConfig: ChainConfig, tokenAddress: string): boolean => {
  return chainConfig.tokens.some((t) => t.address.toLowerCase() === tokenAddress.toLowerCase())
}
