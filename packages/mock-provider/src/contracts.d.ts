export type ApiName = 'network' | 'identity' | 'lb';
export declare const SPEC_FILES: Record<ApiName, string>;
/** Version prefix each server is called with (the provider drops the first path segment). */
export declare const VERSION_PREFIX: Record<ApiName, string>;
export interface Operation {
    api: ApiName;
    method: string;
    path: string;
    operationId: string;
    regex: RegExp;
    paramNames: string[];
    requestSchema?: string;
    /** status ("200", "default") -> schema ref, or null when the response has no body */
    responses: Record<string, string | null>;
    secured: boolean;
}
export declare function contractsDir(): string;
type Json = Record<string, any>;
export declare class Contracts {
    readonly docs: Record<ApiName, Json>;
    readonly operations: Operation[];
    private readonly ajv;
    private readonly cache;
    constructor(dir?: string);
    private collect;
    private deref;
    /** Finds the operation for a path relative to the API server (version prefix stripped). */
    match(api: ApiName, method: string, path: string): {
        op: Operation;
        params: Record<string, string>;
    } | null;
    /** True when some operation serves this path with another method (-> 405). */
    pathExists(api: ApiName, path: string): boolean;
    private validator;
    validateRequest(op: Operation, body: unknown): string[];
    validateResponse(op: Operation, status: number, body: unknown): string[];
    private run;
    operationIds(): {
        api: ApiName;
        operationId: string;
        method: string;
        path: string;
    }[];
}
export {};
