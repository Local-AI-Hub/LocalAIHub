const assert=require('node:assert/strict');
const resources=require('../electron/services/workerResources');
const {trackingClock}=require('../electron/services/motionWorkers');
const {requirements}=require('./prepare-sam-runtime');
const pins=require('../electron/services/samRuntime.lock.json');

const tick=trackingClock();
// Nearly a minute of model startup, three 3s observations, then an outlier.
assert.deepEqual([57000,60000,63000,66000,96000,99000].map((t,i)=>tick(11-i,t)),
  [undefined,undefined,undefined,24,21,18]);
assert.equal(tick(0,100000),0);
const old={threads:4,parallel:1,headroom:{},cooldown:0};
assert.deepEqual(resources.validate(old,12),old);
assert.equal(resources.validate({...old,samRamReserve:1024},12).samRamReserve,1024);
assert.throws(()=>resources.validate({...old,samRamReserve:-1},12));
assert.match(resources.samMemory(4800,0),/Low RAM/);
assert.throws(()=>resources.samMemory(6000,1024),/Free memory/);
assert.equal(resources.samMemory(6144,1024),'');
assert.equal(requirements().length,67);
assert.deepEqual(requirements().map(s=>s.replace('==','-')),pins.packages);
assert.ok(requirements().includes('torch==2.7.1+cu126'));
console.log('Post-load ETA, outlier, RAM reserve, old settings and setup pins passed');
