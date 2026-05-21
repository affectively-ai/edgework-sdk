declare module 'zod' {
  export const z: any;
  export namespace z {
    export type infer<T> = any;
    export type ZodTypeAny = any;
    export type ZodSchema<T = any> = any;
    export type ZodObject<T = any> = any;
    export type ZodArray<T = any> = any;
    export type ZodEnum<T = any> = any;
    export type ZodOptional<T = any> = any;
    export type ZodDefault<T = any> = any;
  }
  export default z;
}

declare module 'viem' {
  export const createPublicClient: any;
  export const createWalletClient: any;
  export const http: any;
  export const parseEther: any;
  export const formatEther: any;
  export const parseUnits: any;
  export const formatUnits: any;
  export const parseAbiItem: any;
  export const decodeEventLog: any;
  export type Address = string;
  export type Hash = string;
}

declare module 'viem/chains' {
  export const mainnet: any;
  export const sepolia: any;
  export const polygon: any;
  export const optimismSepolia: any;
}

declare module 'viem/accounts' {
  export const privateKeyToAccount: any;
}

declare module 'ethers' {
  export const ethers: any;
  export const JsonRpcProvider: any;
  export const Contract: any;
  export const Wallet: any;
  export const id: any;
  export const solidityPackedKeccak256: any;
  export const getBytes: any;
  export default ethers;
}

declare module 'node-fetch' {
  const fetch: typeof globalThis.fetch;
  export default fetch;
}

declare module 'react/jsx-runtime' {
  export const jsx: any;
  export const jsxs: any;
  export const Fragment: any;
}

declare namespace React {
  type ReactNode = any;
  type FC<P = Record<string, unknown>> = (props: P) => any;
  type CSSProperties = Record<string, string | number>;
  type ChangeEvent<T = unknown> = { target: T };
}

declare namespace JSX {
  interface IntrinsicElements {
    [elemName: string]: any;
  }
}

declare module 'express' {
  const express: any;
  export default express;
  export const Router: any;
  export type Request = any;
  export type Response = any;
  export type NextFunction = any;
}

declare module '@apollo/server' {
  export class ApolloServer {
    constructor(...args: any[]);
    [key: string]: any;
  }
}

declare module 'fastify' {
  const fastify: any;
  export default fastify;
}

declare module 'graphql' {
  export type DocumentNode = any;
  export type ValueNode = any;
  export const parse: any;
  export const GraphQLSchema: any;
  export const GraphQLObjectType: any;
  export const GraphQLString: any;
  export const GraphQLList: any;
  export const GraphQLNonNull: any;
}

declare module 'graphql-yoga' {
  export const createYoga: any;
}

declare module '@opentelemetry/api' {
  export const trace: any;
  export const context: any;
  export const SpanStatusCode: any;
  export type Span = any;
  export type TracerProvider = any;
}

declare module '@opentelemetry/sdk-trace-base' {
  export class BasicTracerProvider {
    constructor(...args: any[]);
    [key: string]: any;
  }
  export class BatchSpanProcessor {
    constructor(...args: any[]);
  }
  export class ConsoleSpanExporter {
    constructor(...args: any[]);
  }
  export class SimpleSpanProcessor {
    constructor(...args: any[]);
  }
  export type SpanProcessor = any;
}

declare module '@opentelemetry/sdk-trace-node' {
  export class NodeTracerProvider {
    constructor(...args: any[]);
    [key: string]: any;
  }
}

declare module '@opentelemetry/exporter-trace-otlp-http' {
  export class OTLPTraceExporter {
    constructor(...args: any[]);
  }
}

declare module '@opentelemetry/resources' {
  export const resourceFromAttributes: any;
}

declare module '@a0n/auth' {
  const auth: any;
  export default auth;
}

declare module '@a0n/gnosis' {
  export const GnosisEngine: any;
}

declare module '@a0n/gnosis/*' {
  export const KnotgraftClient: any;
  export const startKnotgraftFabric: any;
  export const KnotgraftSyzygyCannon: any;
  export const KnotgraftDiversityClient: any;
}

declare module '@a0n/x-gql' {
  export type GqlArg = any;
  export type GqlField = any;
  export type GqlSchema = any;
  export type GqlType = any;
}

declare module '@a0n/cli-kernel' {
  export class Command {
    constructor(...args: any[]);
    [key: string]: any;
  }
}
