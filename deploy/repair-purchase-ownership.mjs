// One-time repair for this personal installation's existing fragmented purchase records.
// Explicitly limited to four receipt records; unknown installations fail closed.
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('/data/foodflow.sqlite');
const owners = db.prepare('SELECT DISTINCT device_id FROM receipts').all().map(r=>r.device_id);
const count = db.prepare('SELECT COUNT(*) AS n FROM receipts').get().n;
if (owners.length !== 4 || count !== 4) throw new Error('Expected exactly the four inspected receipts/owners; no changes applied');
const owner = owners[0];
await new Promise((resolve,reject)=>{import('node:sqlite').then(async({backup})=>{try{await backup(db,`/data/before-ownership-repair-${Date.now()}.sqlite`);resolve();}catch(e){reject(e);}});});
db.exec('BEGIN');
try {
  for (const device of owners) {
    db.prepare('INSERT OR REPLACE INTO device_aliases(device_id,owner_id) VALUES (?,?)').run(device,owner);
    db.prepare('UPDATE receipts SET device_id=? WHERE device_id=?').run(owner,device);
    db.prepare('UPDATE pantry_lots SET device_id=? WHERE device_id=?').run(owner,device);
  }
  db.exec('COMMIT');
  console.log(JSON.stringify({repairedReceipts:count,linkedPurchaseDevices:owners.length}));
} catch(error) {db.exec('ROLLBACK');throw error;}
