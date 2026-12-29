import {execFileSync as exec,spawnSync} from 'node:child_process'
import {mkdtempSync,readFileSync,writeFileSync, mkdirSync, copyFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import path from 'node:path'
mkdirSync('.local', {recursive:true})
// Isolate the test commits from the project. Keep failed fixtures for diagnosis.
const cwd=mkdtempSync('.local/guard-')
const git=(...args)=>exec('git',['-c','core.autocrlf=false','-c','user.name=Fixture','-c','user.email=fixture@example.invalid',...args],{cwd,encoding:'utf8'}).trim()
const guard=(...args)=>spawnSync(process.execPath,['--input-type=module','-',...args],{cwd,encoding:'utf8',input:git('show','HEAD:scripts/ralph/guard.mjs')})
const write=(file,text)=>writeFileSync(path.join(cwd,file),text)
const get=file=>readFileSync(path.join(cwd,file),'utf8')
const prd='scripts/ralph/prd.json'
const log='scripts/ralph/progress.txt'
for(const dir of ['src','scripts/ralph']) mkdirSync(path.join(cwd,dir),{recursive:true})
for (const file of [prd,log,'scripts/ralph/guard.mjs','scripts/ralph/ralph.sh']) copyFileSync(file,path.join(cwd,file))
const plan=JSON.parse(get(prd))
plan.userStories.forEach(s=>s.passes=false)
write(prd,JSON.stringify(plan))
write('package.json','{}')
git('init','-b',plan.branchName)
git('add','.')
git('commit','-qm','test fixture')
const base=git('rev-parse','HEAD')
assert.equal(guard('before').status,0)
plan.userStories[0].passes=true
write(prd,JSON.stringify(plan))
write(log,get(log)+'\nIN-01\n')
write('src/a.js','export const example=1\n')
const first=guard('validate',base)
assert.equal(first.status,0,first.stderr.slice(0,220))
assert.notEqual(guard('validate','000000').status,0)
write('package.json','{"scripts":{"test":"unexpected"}}')
assert.match(guard('validate',base).stderr,/Unexpected change/)
write('package.json','{}')
assert.equal(guard('after',base).status,0)
assert.equal(git('status','--porcelain'),'')
assert.match(git('log','-1','--oneline'),/IN-01/)
console.log('Guard checks passed: correct scope, stale base rejected, extra changes rejected, single story committed')
