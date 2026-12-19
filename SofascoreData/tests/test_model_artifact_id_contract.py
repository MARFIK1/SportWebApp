import base64
import json
import tempfile
import unittest
from pathlib import Path

from sofascore.model_release import artifact_contract_from_manifest


VECTORS_PATH = Path(__file__).parent / 'fixtures' / 'model_artifact_id_vectors.json'


class ModelArtifactIdContractTests(unittest.TestCase):
    def test_shared_vectors_match_the_python_artifact_contract(self):
        vectors = json.loads(VECTORS_PATH.read_text(encoding='utf-8'))['vectors']
        self.assertGreaterEqual(len(vectors), 8)
        with tempfile.TemporaryDirectory() as tmp:
            for vector in vectors:
                with self.subTest(vector['name']):
                    artifact_path = None
                    if 'artifact_base64' in vector:
                        artifact_path = Path(tmp) / 'artifact.pkl'
                        artifact_path.write_bytes(base64.b64decode(vector['artifact_base64']))
                    contract = artifact_contract_from_manifest(json.loads(vector['manifest_text']), artifact_path)
                    self.assertEqual(contract['artifact_id'], vector['expected_artifact_id'])


if __name__ == '__main__':
    unittest.main()
