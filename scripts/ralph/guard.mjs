import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const git = (...args) => execFileSync('git', args, {encoding:'utf8'}).trimEnd()
const prd = 'scripts/ralph/prd.json'
const log = 'scripts/ralph/progress.txt'
const plan = JSON.parse(git('show','HEAD:' + prd))
const branch = git('branch','--show-current')
assert.ok(branch.startsWith('ralph/') && branch===plan.branchName,'Check out the PRD branch first')
const pending = plan.userStories.filter(s=>s.passes===false).sort((a,b)=>a.priority-b.priority)
const story = pending[0]
assert.ok(story && /^[A-Z]+-\d+$/.test(story.id),'No valid pending story')
if (process.argv[2]==='before') {
  assert.equal(git('status','--porcelain'),'','Commit or stash local changes first')
  console.log('Next story',story.id,story.title)
} else if (['validate','after'].includes(process.argv[2])) {
  assert.equal(git('rev-parse','HEAD'),process.argv[3],'Base commit changed during iteration')
  story.passes=true
  assert.deepEqual(JSON.parse(readFileSync(prd,'utf8')),plan,'Only the selected story may pass')
  const previous = git('show','HEAD:'+log).replaceAll('\r','')
  const progress = readFileSync(log,'utf8').replaceAll('\r','')
  assert.ok(progress.startsWith(previous+'\n') && progress.slice(previous.length).includes(story.id),'Missing progress entry')
  assert.equal(git('diff','--cached','--name-only'),'','Unexpected staged changes')
  const changed = git('ls-files','--modified','--others','--exclude-standard','-z').split('\0').filter(Boolean)
  assert.ok(changed.some(p=>p.startsWith('src/')),'No source change')
  assert.ok(changed.every(p=>p===log || p===prd || /^(src|tests)\/[\w./-]+\.(js|css|html)$/.test(p)), 'Unexpected change')
  if (process.argv[2]==='validate') process.exit(0)
  git('add','--',...changed)
  git('diff','--cached','--check')
  console.log(git('commit','-m','feat: '+story.id+' '+story.title))
} else throw Error('Expected before, validate or after')
