import tempfile, unittest
from pathlib import Path
from bundle_transaction import snapshot, seal, restore

class BundleTransactionTests(unittest.TestCase):
    def test_all_files_and_absent_file_restored(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td); a=root/'foods.json'; b=root/'provenance.json'; c=root/'new.json'
            a.write_text('old-food'); b.write_text('old-meta'); backup=root/'backup'
            snapshot(root,[a,b,c],backup)
            a.write_text('new-food'); b.write_text('new-meta'); c.write_text('new')
            seal(root,backup); restore(root,backup)
            self.assertEqual(a.read_text(),'old-food'); self.assertEqual(b.read_text(),'old-meta'); self.assertFalse(c.exists())
    def test_restore_refuses_later_edit(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td); a=root/'foods'; a.write_text('a'); backup=root/'backup'
            snapshot(root,[a],backup); a.write_text('b'); seal(root,backup); a.write_text('c')
            with self.assertRaises(RuntimeError): restore(root,backup)
            self.assertEqual(a.read_text(),'c')
    def test_unsealed_partial_apply_restored(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td); a=root/'foods'; b=root/'meta'; a.write_text('a'); b.write_text('m'); backup=root/'backup'
            snapshot(root,[a,b],backup); a.write_text('new'); restore(root,backup,False)
            self.assertEqual(a.read_text(),'a'); self.assertEqual(b.read_text(),'m')
    def test_corrupt_backup_refused_before_write(self):
        with tempfile.TemporaryDirectory() as td:
            root=Path(td); a=root/'foods'; a.write_text('a'); backup=root/'backup'
            snapshot(root,[a],backup); a.write_text('b'); seal(root,backup); (backup/'files'/'foods').write_text('wrong')
            with self.assertRaises(RuntimeError): restore(root,backup)
            self.assertEqual(a.read_text(),'b')
if __name__=='__main__': unittest.main()
