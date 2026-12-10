import json
import os
import shutil
import subprocess
import sys
import unittest


class TestColleagueAndPredictiveIntegrations(unittest.TestCase):
    def test_scaler_json_validity(self):
        for path in [os.path.join("data", "scaler.json"), os.path.join("app", "data", "scaler.json")]:
            self.assertTrue(os.path.exists(path), f"Missing {path}")
            with open(path, "r", encoding="utf-8") as f:
                scaler = json.load(f)
            for col in ["HR", "MAP", "Resp", "Creatinine", "Platelets", "BUN", "WBC"]:
                self.assertIn(col, scaler)
                self.assertGreater(scaler[col]["sd"], 0)
                self.assertGreater(scaler[col]["n_obs"], 100)

    def test_colleague_cohort_and_notes(self):
        path = os.path.join("app", "data", "colleague_cohort.json")
        self.assertTrue(os.path.exists(path), f"Missing {path}")
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        self.assertEqual(data["total_patients"], 24)
        self.assertEqual(len(data["patients"]), 24)
        for pt in data["patients"]:
            self.assertTrue(pt["progress_note"], f"Empty progress note for {pt['short_id']}")
            self.assertGreaterEqual(len(pt["timeline"]), 8)
            first_hr = pt["timeline"][0]
            self.assertIsNotNone(first_hr["vitals"]["hr"])
            self.assertIsNotNone(first_hr["vitals"]["map"])
            self.assertIn("HR", first_hr["z_scores"])

    def test_predictive_model_artifact(self):
        path = os.path.join("app", "data", "predictive_model.json")
        self.assertTrue(os.path.exists(path), f"Missing {path}")
        with open(path, "r", encoding="utf-8") as f:
            model = json.load(f)
        self.assertIn("logistic_regression", model)
        self.assertIn("neural_network", model)
        self.assertGreaterEqual(len(model["neural_network"]["folds"]), 3)
        self.assertIn("ensemble", model)
        auroc = model["ensemble"]["test_metrics"]["auroc"]
        self.assertGreaterEqual(auroc, 0.75, f"Test AUROC too low: {auroc}")
        self.assertEqual(len(model["features"]), len(model["logistic_regression"]["weights"]))

    def test_hybrid_vector_parity_and_search(self):
        node_bin = shutil.which("node")
        if not node_bin:
            self.skipTest("Node.js not available in PATH for JS-Python vector parity test")

        kb_path = os.path.join("app", "data", "knowledge_index.json")
        self.assertTrue(os.path.exists(kb_path), f"Missing {kb_path}")
        sys.path.insert(0, os.path.abspath("scripts"))
        from generate_vector_index import compute_semantic_vector

        with open(kb_path, "r", encoding="utf-8") as f:
            chunks = json.load(f)["chunks"]
        self.assertEqual(len(chunks), 165)

        js_script = """
import fs from 'fs';
import { computeClinicalVector, LocalVectorIndex, buildBedsideQueryText } from './app/js/vectorSearch.js';

const kb = JSON.parse(fs.readFileSync('./app/data/knowledge_index.json', 'utf8'));
let maxDiff = 0;
let maxDiffId = '';
for (const c of kb.chunks) {
  const vec = computeClinicalVector(c.text, c.clinical_triggers, c.category);
  for (let i = 0; i < vec.length; i++) {
    const d = Math.abs(vec[i] - c.embedding[i]);
    if (d > maxDiff) { maxDiff = d; maxDiffId = c.id; }
  }
}

const idx = new LocalVectorIndex();
idx.chunks = kb.chunks;
idx.dimensions = kb.dimensions || 384;
idx.isLoaded = true;
idx._ensureLexicalStats();

const qText = buildBedsideQueryText(
  { map: 55, o2sat: 91 },
  { lactate_mmol_l: 4.5, creatinine_mg_dl: 2.3, platelets_k_ul: 85, bilirubin_total_mg_dl: 1.2 },
  { total: 9, cv: 4, renal: 2, coag: 2, liver: 1, resp: 0 },
  { status: 'Septic Shock' },
  [],
  ['vancomycin', 'cefepime', 'gentamicin'],
  { norepinephrine: 0.15, fluidBolusMlKg: 30 }
);
const bedsideHits = idx.search(qText, ['SEPSIS3_CONFIRMED', 'MAP_LT_65', 'LACTATE_GE_4', 'AKI_PRESENT', 'DRUG_CEFEPIME'], 4);
const copilotHits = idx.searchByQueryAndTriggers('cefepime neurotoxicity creatinine', ['AKI_PRESENT', 'DRUG_CEFEPIME'], 5);

console.log(JSON.stringify({
  maxDiff,
  maxDiffId,
  bedsideIds: bedsideHits.map(c => ({ id: c.id, cos: c.cosineSimilarity, hybrid: c.hybridScore })),
  copilotIds: copilotHits.map(c => ({ id: c.id, lex: c.lexicalScore, cos: c.cosineSimilarity }))
}));
"""
        proc = subprocess.run(
            [node_bin, "--input-type=module", "-e", js_script],
            capture_output=True,
            text=True,
            check=True,
        )
        res = json.loads(proc.stdout.strip().splitlines()[-1])
        self.assertLessEqual(res["maxDiff"], 1e-4, f"384-d vector parity drift on {res['maxDiffId']}: {res['maxDiff']}")

        # Verify Python compute_semantic_vector also matches a non-ASCII chunk (SSC-2021-SEC44-P1)
        sec44 = next(c for c in chunks if c["id"] == "SSC-2021-SEC44-P1")
        py_vec = compute_semantic_vector(sec44["text"], sec44["clinical_triggers"], sec44["category"])
        self.assertLessEqual(max(abs(a - b) for a, b in zip(py_vec, sec44["embedding"])), 1e-5)

        self.assertEqual(len(res["bedsideIds"]), 4)
        self.assertTrue(all(h["cos"] > 0.15 for h in res["bedsideIds"]))
        self.assertEqual(len(res["copilotIds"]), 5)
        self.assertTrue(any("CEFEPIME" in h["id"] for h in res["copilotIds"]))


if __name__ == "__main__":
    unittest.main()
