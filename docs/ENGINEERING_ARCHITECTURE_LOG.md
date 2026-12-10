# Engineering Architecture & System Lineage Log
**Project:** Local RAG-Powered Sepsis Clinical Treatment Recommender  
**Audience:** Software Engineers, Backend Developers, ML Researchers, Institutional Reviewers  
**Last Updated:** December 2026 • v1.3.0-clinical  

> **Companion Developer Guide:** For a concise file-to-runtime call graph (`renderCurrentState()` -> `ClinicalSynthesizer`) and offline script execution order, see [`docs/CODE_ARCHITECTURE.md`](CODE_ARCHITECTURE.md).  
> **v1.3.0-clinical Updates:** Added 4-stage progressive zero-scroll workstation, live browser 384-d query vectorization (`0.00000` Python parity), `Ask Clinical AI` tri-signal BM25+cosine Copilot, Docker `/api/ollama/` reverse proxy, `5-Fold PLE-ResNet` (`predictiveModel.js`), and `24`-stay partner cohort integration (`colleague_cohort.json`).

---

## 1. Executive Summary & System Design

This log captures the technical specifications, implemented formulas, model lineage, and known simplifications of the Sepsis CDS workstation (`app/index.html` + `app/js/*.js` + `scripts/*.py`). Underlying telemetry, latencies, and model metadata are also viewable live inside the application via **Dev Telemetry (`Ctrl + Shift + D`)**.

---

## 2. Inference & Deployment Topology

```
                                  [ Bedside Patient Vitals & Labs ]
                                                  |
                                                  v
                              +---------------------------------------+
                              | Deterministic Sepsis-3 SOFA Engine    |
                              | (5 evaluated organs; zero LLM math)   |
                              +---------------------------------------+
                                                  |
                                                  v
                              +---------------------------------------+
                              | 8-Rule Organ & Drug Safety Gatekeeper |
                              | (Creatinine, SpO2/FiO2, Bilirubin)    |
                              +---------------------------------------+
                                                  |
                        +-------------------------+-------------------------+
                        |                                                   |
                        v                                                   v
           [ Mode 2A: Standard CDS ]                            [ Mode 2B: Local AI Hybrid ]
           - In-Memory Deterministic Rules                      - Local Ollama (/api/ollama proxy or 127.0.0.1:11434)
           - Latency < 2 ms; 0% Hallucination                   - Models: qwen2.5:1.5b, llama3.2, phi3
           - Green "DETERMINISTIC RULE ENGINE" Banner           - Purple "HYBRID: AI SBAR + RULE SAFETY" Banner
                                                                - Real-time "Ask Clinical AI" Copilot (60s timeout)
                                                                - Automatic Rule Fallback when Ollama is offline

           [ Mode 1: WebGPU Adapter Check ] -> Probes navigator.gpu readiness and falls back to Mode 2A rules
```

---

## 3. Vector Representation & Hybrid Retrieval (`app/js/vectorSearch.js` & `scripts/generate_vector_index.py`)

The knowledge base (`app/data/knowledge_index.json`) contains **165 chunks** (`51` hand-curated bundle/dosing protocols + `114` parsed SSC-2021 XML section chunks from PMC8486643, plus Sepsis-3 PMC4968574 and openFDA drug labeling).

* **Vectorizer (`clinical-semantic-384d-v1`):** Deterministic 384-dimensional L2-normalized feature vectors built from signed hashing of Unicode word unigrams (`SHA-256`) and character trigrams (`MD5`), `15` dedicated `8-dimension` clinical concept anchor blocks, and hashed trigger boosts. In-browser `computeClinicalVector()` matches `generate_vector_index.py` with `0.00000` maximum absolute deviation across all 165 chunks (historical project notes referenced `all-MiniLM-L6-v2`, which is not loaded at runtime).
* **Bedside Hybrid Ranking (`LocalVectorIndex.search`):**
  $$\text{score} = 0.65 \cdot \cos(\mathbf{v}_q, \mathbf{v}_c) + 0.35 \cdot \frac{|T_q \cap T_c|}{\max(1, \min(|T_q|, 5))}$$
  where $\mathbf{v}_q$ is vectorized live from `buildBedsideQueryText()` across abnormal vitals, labs, SOFA elevations, alerts, selected antimicrobials, and what-if settings (top-4 returned to synthesis; top-3 evaluated in benchmarks).
* **Interactive Copilot Ranking (`searchByQueryAndTriggers`):** Fuses normalized Okapi BM25 scores (with clinical synonym expansion such as `aki`/`cr` -> `creatinine`/`renal`, `zosyn` -> `piperacillin-tazobactam`) with 384-d cosine and trigger overlap:
  $$\text{score}_{\text{copilot}} = 0.45 \cdot \text{BM25}_{\text{norm}} + 0.35 \cdot \cos(\mathbf{v}_q, \mathbf{v}_c) + 0.20 \cdot \text{tagScore}$$

---

## 4. Clinical & Mathematical Models

### 4.1. Deterministic Sepsis-3 SOFA Engine (`app/js/sofaEngine.js`)
Computes five organ sub-scores (**maximum attainable total = 20 with vasopressors; 17 without**) against Singer et al. (*JAMA*, 2016) cutoffs:
* **Respiration:** Evaluated via $\text{SpO}_2/\text{FiO}_2$ proxy (defaults `98%` and `0.21`) against $\text{PaO}_2/\text{FiO}_2$ cutoffs (`<400: 1`, `<300: 2`, `<200: 3`, `<100: 4`) without mechanical ventilation requirement.
* **Coagulation:** Platelets ($\times 10^3/\mu\text{L}$).
* **Liver:** Total Serum Bilirubin ($\text{mg/dL}$, default `0.6` if unmeasured).
* **Cardiovascular:** MAP and interactive simulator vasopressor doses (cohort stays contain no vasopressor infusion columns).
* **Renal:** Serum Creatinine ($\text{mg/dL}$, urine output not present in dataset).
* **Central Nervous System (GCS):** Not implemented (`GCS` not available in demonstration cohort).
* **Staleness Flagging (LOCF):** Last-Observation-Carried-Forward flags observations older than `6` hours ($\Delta t > 6\text{h}$).
* **Classification Limitation:** `classifySepsisStatus()` evaluates absolute `Total SOFA >= 2` rather than baseline-relative $\Delta\text{SOFA} \ge 2$ without a suspected-infection flag.

### 4.2. Hemodynamic "What-If" Simulator (`app/js/whatIfSimulator.js`)
Heuristic equations implemented in `simulateHemodynamics()` *(replacing earlier historical draft formulas `0.28 * volume` cap `18` / `240 * dose` cap `36`)*:
* **Fluid MAP Gain:** If baseline $\text{MAP} < 65$, $\min(14, (\text{bolus}/30)\times 10)$; else $\min(6, (\text{bolus}/30)\times 4)$ mmHg ($\text{bolus} \in [0, 40]\text{ mL/kg}$).
* **Norepinephrine MAP Gain:** $\min(35, (\text{dose}/0.1)\times 8)$ mmHg ($\text{dose} \in [0, 0.5]\text{ }\mu\text{g/kg/min}$).
* **Vasopressin Add-On:** $+6\text{ mmHg}$ if `0.03 units/min` toggle is enabled.
* **Simulated MAP & Lactate:** $\text{MAP}_{\text{sim}} = \text{round}(\min(110, \text{MAP}_{\text{base}} + \Delta\text{fluid} + \Delta\text{norepi} + \Delta\text{vaso}))$; lactate scales by $0.85$ when $\text{MAP}_{\text{sim}} \ge 65$ and ($\text{bolus} \ge 20$ or $\text{norepi} > 0$).
* **Pulmonary Overload Score (`0–100`):** $+40$ if $\text{bolus} \ge 30$; $+30$ if $\ge 40$; $+25$ if $\text{S/F} < 300$; $+30$ if $\text{S/F} < 200$ (capped at `100`).

### 4.3. Tier 1 Predictive Early Warning Engine (`5-Fold PLE-ResNet`, `app/js/predictiveModel.js`)
Executes in-browser forward passes using weights exported in `app/data/predictive_model.json` (`1.45 MB`), trained in `notebooks/kaggle-sepsis-predictive-model.ipynb` / `scripts/train_predictive_model.py` across `3,998` ICU patients (`2,798` train / `600` val / `600` held-out test; `155,406` total hours; `359` sepsis-positive patients):

* **Strict Causal Feature Engineering (`79` -> `261D` PLE):** Extracts `79` strictly causal per-hour features from raw clinical units (zero future leakage), spanning raw vitals/labs, shock indices (`ShockIndex`, `ROX_proxy`, `PulsePressure`), clinical hinges (`Lactate_hinge`, `Creat_high_hinge`, etc.), staleness timers (`Hrs_since_Lactate/WBC/Creatinine`), 6h/12h rolling min/max/mean/std/deltas, and partial acuity scores (`qSOFA_partial`, `SIRS_count`, `SOFA_partial`, `NEWS2_proxy`). Features are encoded via **Piecewise Linear Encoding (PLE)** bins plus missingness indicators (`261` total dimensions).
* **5-Fold Residual MLP & Platt Calibration:** Averages logits across 5 fold-trained `LayerNorm + SiLU + Residual Skip` (`hidden_dim = 64`, `skip_scale = 0.5`, `34,119` params/fold) networks (`train OOF AUROC = 0.7651`; fold val AUROCs `[0.7232, 0.7866, 0.8086, 0.7949, 0.7754]`) and applies validation-fitted Platt sigmoid scaling (`a = 0.495428`, `b = -2.313451`).
* **Two-Tier Alarm Discipline & Held-Out Test Metrics (`N = 600`):**
  * **Watchlist (`>= 2.92%`):** Early surveillance tier flagging `50/54` sepsis test patients prior to onset.
  * **Critical Action (`>= 6.98%`):** High-specificity tier evaluated both hourly (`AUROC 0.8227`, `Patient AUROC 0.8269`, `AUPRC 0.092`, `Patient AUPRC 0.4527`, `PhysioNet Utility 0.5322`, `Brier 0.0202`, `ECE 0.0014`, `Sensitivity 0.3340`, `Specificity 0.9511`, `4.79 FP/100h`, `median lead 13.5h`) and with **2-of-3-hour sustained confirmation** (`Sensitivity 0.4630`, `Specificity 0.9231`, `PPV 0.3731`).
* **Bedside Interpretability & Cohort Z-Score Bridge:** Real-time zero-baseline ablation surfaces **Top Risk Drivers** in physical units and cohort SDs. Full-cohort `scaler.json` de-standardizes `24` partner ICU trajectories (`app/data/colleague_cohort.json`) alongside a `Partner / Colleague Note` tab on Page 4.

---

## 5. Quantitative 25-Patient Validation Benchmark (`1,313` Hours)

Evaluated across `25` PhysioNet Training Set A stays (**`6` Septic Shock, `6` Pre-Sepsis Transition, `6` Acute Kidney Injury, `7` Non-Sepsis SIRS Controls**):
* **Contraindication Recall:** **100.0%** (`0` missed renal/neurotoxicity alerts).
* **Hybrid Retrieval Precision@3:** **100.0% (CLI Python)** / **98.8% (Chrome V8 browser)**.
* **In-Browser Mean Retrieval Latency:** **0.31 ms** in Chrome V8 (`10.3–11.6 ms` Python scalar evaluation in `scripts/run_benchmarks.py` when computing live 384-d query vectors per hour).

---

## 6. Accessing Telemetry & Running Tests (`21` Automated Tests)

1. **In-Browser Drawer:** Press `Ctrl + Shift + D` or click **Dev Telemetry** in the header.
2. **Browser Developer Tools (`F12`):** Click **Dump Telemetry to DevTools (F12)** inside the drawer.
3. **Automated Tests & Checks:**
   * Python clinical rules (`13`), cohort/384-d vector parity (`4`), and PLE-ResNet Node parity (`4`): `python -m unittest discover -s tests -v`
   * Client JS ES6 syntax across all 11 modules: `node --check app/js/<module>.js`
   * Static server check: `python scripts/test_server.py`
   * CLI 25-patient benchmark: `python scripts/run_benchmarks.py`
