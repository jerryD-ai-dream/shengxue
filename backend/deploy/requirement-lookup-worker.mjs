/** 选科要求查询线程：自己开一个只读的数据库连接，首次读一个省的 2–5 秒不会卡住主进程。 */
import { parentPort, workerData } from 'node:worker_threads';
import { createD1 } from './d1-shim.mjs';
import { LookupInputError, lookupRequirements } from '../server-api/requirement-lookup.mjs';
import { setRequirementCacheMax } from '../server-api/selection-analysis.mjs';

setRequirementCacheMax(workerData.cacheMax);
const db = createD1(workerData.dbPath);
db._native.exec('PRAGMA query_only = ON');
let tail = Promise.resolve();
parentPort.on('message', ({ id, query }) => {
  tail = tail.then(async () => {
    try { parentPort.postMessage({ id, result: await lookupRequirements(db, query) }); }
    catch (error) { parentPort.postMessage({ id, input: error instanceof LookupInputError, message: String(error?.message || error) }); }
  });
});
