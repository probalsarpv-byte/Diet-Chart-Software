"""Standard library regression tests for ICI-F accounting; not native app tests."""
import sys, pathlib, unittest
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'scripts'))
from qa_ici_f import check_benchmark,summarize,stage_result,execute
class TestGate(unittest.TestCase):
    def report(self):return {'run_id':'r','results':[{'case_id':'a','status':'PROBE_PASS'},{'case_id':'b','status':'PROBE_PASS'}],'summary':{'total':2,'probes_executed':2,'probe_pass':2,'probe_fail':0,'pending_fixture':0,'clinical_release':'NO_GO','independent_gold_standard_validated':0}}
    def test_fresh_pass(self):self.assertTrue(check_benchmark(self.report(),'r',{'a','b'})[0])
    def test_stale_report(self):self.assertFalse(check_benchmark(self.report(),'old',{'a','b'})[0])
    def test_duplicate(self):r=self.report();r['results'][1]['case_id']='a';self.assertFalse(check_benchmark(r,'r',{'a','b'})[0])
    def test_failed_case(self):r=self.report();r['results'][1]['status']='PROBE_FAIL';self.assertFalse(check_benchmark(r,'r',{'a','b'})[0])
    def test_pending_case(self):r=self.report();r['results'][1]['status']='PENDING_FIXTURE';self.assertFalse(check_benchmark(r,'r',{'a','b'})[0])
    def test_false_summary(self):r=self.report();r['summary']['probe_pass']=1;self.assertFalse(check_benchmark(r,'r',{'a','b'})[0])
    def test_no_certification(self):r=self.report();r['summary']['clinical_release']='GO';self.assertFalse(check_benchmark(r,'r',{'a','b'})[0])
    def test_skipped_not_pass(self):self.assertEqual(summarize([stage_result('build','FAIL'),stage_result('browser','BLOCKED')])['engineering_gate'],'NOT_PASS')
    def test_pass_is_not_clinical_release(self):r=summarize([stage_result('build','PASS')]);self.assertEqual(r['engineering_gate'],'PASS');self.assertEqual(r['clinical_release'],'NO_GO')
    def test_not_run(self):self.assertEqual(summarize([stage_result('test','NOT_RUN')])['engineering_gate'],'NOT_PASS')
    def test_duplicate_stage_cannot_hide_failure(self):self.assertEqual(summarize([stage_result('build','FAIL'),stage_result('build','PASS')])['engineering_gate'],'NOT_PASS')
    def test_malformed_summary(self):r=self.report();r['summary']=None;self.assertFalse(check_benchmark(r,'r',{'a','b'})[0])
    def test_malformed_case_id(self):r=self.report();r['results'][0]['case_id']=[];self.assertFalse(check_benchmark(r,'r',{'a','b'})[0])
if __name__=='__main__':unittest.main()
