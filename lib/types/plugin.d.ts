/**
 * dsh wiring for pinboard: notes pinned once in any session reach every future
 * session through a system-prompt section. The section text is a provider, so
 * pins added mid-run appear on the next assembly without restarting dsh.
 */
import type { Context } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import { addPin, type Pin } from './pins.ts';
export declare const name = "pinboard";
export declare const inject: string[];
export interface Config {
    enabled: boolean;
    dataPath?: string;
    /** how many hits /facts find and fact_search print */
    factLimit: number;
    /** one-time migration source, left untouched */
    factsPath: string;
    limit: number;
    maxChars: number;
    order: number;
    /** cap for a single injected pin line (0 = unlimited) */
    maxSinglePinChars: number;
    /** append a one-line reminder to consult fact_search for facts that change over time */
    nudge: boolean;
}
export declare const Config: Schema<Schemastery.ObjectS<NoInfer<{
    enabled: Schema<boolean, boolean, "defined">;
    dataPath: Schema<string, string, "plain">;
    factLimit: Schema<number, number, "defined">;
    factsPath: Schema<string, string, "defined">;
    limit: Schema<number, number, "defined">;
    maxChars: Schema<number, number, "defined">;
    order: Schema<number, number, "defined">;
    maxSinglePinChars: Schema<number, number, "defined">;
    nudge: Schema<boolean, boolean, "defined">;
}>>, Schemastery.ObjectT<NoInfer<{
    enabled: Schema<boolean, boolean, "defined">;
    dataPath: Schema<string, string, "plain">;
    factLimit: Schema<number, number, "defined">;
    factsPath: Schema<string, string, "defined">;
    limit: Schema<number, number, "defined">;
    maxChars: Schema<number, number, "defined">;
    order: Schema<number, number, "defined">;
    maxSinglePinChars: Schema<number, number, "defined">;
    nudge: Schema<boolean, boolean, "defined">;
}>>, "plain">;
export declare const NUDGE_TEXT = "\uFF08\u63D0\u9192\uFF1A\u6D89\u53CA\u53EF\u80FD\u968F\u65F6\u95F4\u53D8\u5316\u7684\u4E8B\u5B9E\u2014\u2014\u503C\u73ED\u3001\u91D1\u989D\u3001\u65E5\u671F\u3001\u6D41\u7A0B\u3001\u8054\u7CFB\u4EBA\u7B49\u2014\u2014\u5148\u8C03\u7528 fact_search \u67E5\u4E8B\u5B9E\u5E93\uFF0C\u4EE5\u4E8B\u5B9E\u5E93\u6700\u65B0\u6761\u76EE\u4E3A\u51C6\u3002\uFF09";
export declare function expandHome(path: string): string;
export declare const LOCK_TIMEOUT_MS = 4000;
export declare const LOCK_STALE_MS = 5000;
export { addPin };
/** Exclusive-create advisory lock. `EEXIST` means someone holds it: spin until
 * the deadline, take over a stale older than LOCK_STALE_MS. Any other open
 * error is thrown and the deadline returns false — callers must NOT save
 * without the lock (the old "proceed unlocked" path lost data). */
export declare function acquireLock(lockPath: string): boolean;
export declare class PinStore {
    readonly path: string;
    /** set by apply() so lock degradation is visible in the plugin log */
    warn?: (message: string) => void;
    constructor(dataPath: string | undefined);
    load(): Pin[];
    /** Number of raw lines `parseLine` rejected (used by `/pins`). */
    skippedCount(): number;
    save(items: Pin[]): void;
    /** ids must never be recycled after a delete, or a user's remembered `#3`
     * silently points at a different note. The high-water mark lives in a sidecar
     * and is raised inside the same locked mutate. */
    seqPath(): string;
    highWater(): number;
    raiseHighWater(id: number): void;
    /** The one write path: load-modify-write under the lock, with a re-read
     * after acquiring it, so each of N concurrent processes keeps its line.
     * A lock that cannot be acquired fails the whole operation — there is no
     * unlocked fallback write any more. */
    mutate(fn: (items: Pin[]) => Pin[]): void;
}
export declare function apply(ctx: Context, config: Config): void;
//# sourceMappingURL=plugin.d.ts.map