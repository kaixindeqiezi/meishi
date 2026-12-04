import test from 'node:test';
import assert from 'node:assert/strict';
import {createDatabase,deviceIdFromRequest} from '../server/db.mjs';
import {buildPriceTrends} from '../server/receipt-service.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('device links apply only to purchase routes, preserving label isolation',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'foodflow-owner-'));
  const db=createDatabase(path.join(dir,'db.sqlite'));
  try {
    db.prepare('INSERT INTO device_aliases VALUES (?,?)').run('device-b','device-a');
    const req=url=>({url,headers:{'x-device-id':'device-b'}});
    assert.equal(deviceIdFromRequest(req('/api/receipts?limit=1'),db),'device-a');
    assert.equal(deviceIdFromRequest(req('/api/pantry/lots/abc/consume'),db),'device-a');
    assert.equal(deviceIdFromRequest(req('/api/labels'),db),'device-b');
    assert.equal(deviceIdFromRequest({url:'/api/receipts',headers:{'x-device-id':'unknown'}},db),'unknown');
  } finally { db.close();fs.rmSync(dir,{recursive:true,force:true}); }
});

test('receipt decorations merge while different meat cuts stay separate',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'foodflow-prices-'));
  const db=createDatabase(path.join(dir,'db.sqlite'));
  try {
    const date=new Date().toISOString().slice(0,10);
    for(let i=0;i<3;i++){
      db.prepare('INSERT INTO receipts(id,device_id,purchased_at,scanned_at) VALUES (?,?,?,?)').run(`r${i}`,'owner',date,`${date}T0${i}:00:00Z`);
      db.prepare('INSERT INTO receipt_items(id,receipt_id,raw_name,canonical_name,unit,unit_price_cents) VALUES (?,?,?,?,?,?)').run(`i${i}`,`r${i}`,'梅花肉',i===0?'*梅花肉':'梅花肉','kg',2000);
    }
    const [trend]=buildPriceTrends(db,'owner');
    assert.equal(trend.purchaseCount,3);
    assert.equal(trend.ingredient,'梅花肉');
    assert.equal(trend.advice,'价格正常');
    assert.equal(trend.history.length,3);
  } finally { db.close();fs.rmSync(dir,{recursive:true,force:true}); }
});
