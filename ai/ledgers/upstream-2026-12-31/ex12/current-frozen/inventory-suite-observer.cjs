// Additive read-only observation: preserve each Jest suite's actual terminal result.
// Does not select, modify, skip tests, change status, or override normal JSON report.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
module.exports=class PersistentSuiteObserver{
 constructor(globalConfig){this.root=globalConfig.rootDir;this.repo=globalConfig.rootDir;this.out=process.env.AIR_SUITE_RECEIPTS;}
 onTestResult(test,result){
  if(!this.out)return;
  const relative=path.relative(this.root||this.repo,test.path).split(path.sep).join('/');
  const file=crypto.createHash('sha256').update(relative).digest('hex')+'.json';
  const receipt={suite:relative,startedAt:result.perfStats?.start,endedAt:result.perfStats?.end,skipped:result.skipped,numPassingTests:result.numPassingTests,numFailingTests:result.numFailingTests,numPendingTests:result.numPendingTests,numTodoTests:result.numTodoTests,assertionResults:result.testResults.map(t=>({fullName:t.fullName,status:t.status,duration:t.duration,failureMessages:t.failureMessages})),failureMessage:result.failureMessage??null,testExecError:result.testExecError?.message??null};
  const final=path.join(this.out,file),tmp=final+'.tmp';fs.writeFileSync(tmp,JSON.stringify(receipt));fs.renameSync(tmp,final);
 }
};
