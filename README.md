# Local RAG-Powered Sepsis Clinical Treatment Recommender

A privacy-preserving, local-first point-of-care **Clinical Decision Support (CDS)** workstation and training simulator for adult ICU sepsis, combining deterministic **Sepsis-3 SOFA scoring**, **antimicrobial renal/hepatic safety gates**, **hybrid guideline retrieval** over the **Surviving Sepsis Campaign (SSC) 2021 Guidelines** and **FDA drug labels**, a calibrated **6-hour neural sepsis risk forecaster**, and optional **local Ollama LLM / Ask Clinical AI Copilot** synthesis.

**100% Client-Side Clinical Execution:** 0 bytes of patient protected health information (PHI) are transmitted to external servers.  
*(Research and educational prototype evaluated on de-identified PhysioNet ICU trajectories; not cleared for clinical use.)*

---

## 1. Quick Start Options

### Option A: Complete Docker Deployment (Includes Nginx Proxy + Local Ollama)
Runs the multi-container stack (Nginx web app on port `8000` with `/api/ollama/` reverse proxy + Ollama inference container + automatic model puller):

```bash
# 1. Clone the repository
git clone https://github.com/emmakowu3579-ui/AI_passport_Sepsis_CDS.git
cd AI_passport_Sepsis_CDS

# 2. Launch the containerized system
docker compose up -d
```

- **Point-of-Care Web App:** Open `http://localhost:8000` in your browser.
- **Ollama Engine & Reverse Proxy:** Nginx forwards same-origin `/api/ollama/` requests cleanly to `ollama:11434` (`OLLAMA_ORIGINS=*`).
- **Default Model:** The `ollama-init` service automatically pulls `qwen2.5:1.5b` on first startup.
- **Stop containers:** `docker compose down`

To run **only** the web app container without Ollama:
```bash
docker compose up -d sepsis-cds
```

After pulling updates or regenerating model/cohort JSON assets, rebuild the static image without restarting Ollama:
```bash
docker compose up -d --no-deps --build sepsis-cds
```

### Option B: Native Python Quickstart (Zero Dependencies — Instant)
Uses **only Python's standard library** (no `pip install` needed for runtime):

```bash
# 1. Clone the repository
git clone https://github.com/emmakowu3579-ui/AI_passport_Sepsis_CDS.git
cd AI_passport_Sepsis_CDS

# 2. Launch the local HTTP server
python run_app.py
```

This launches a multithreaded HTTP server serving `app/` at **`http://localhost:8000`**.

### Option C: GitHub Codespaces / Cloud Browser IDE
Launch the lightweight Python HTTP server inside Codespaces (`port 8000` forwards automatically), or use the Docker Compose stack where Nginx routes `/api/ollama/` internally without browser loopback blocking:
```bash
python run_app.py
```

### Option D: Native Host Ollama Integration (Optional)
If running Ollama natively on macOS, Linux, or Windows (`127.0.0.1:11434` / `localhost:11434`):

1. **Install Ollama:** Download from [https://ollama.com](https://ollama.com).
2. **Pull a Supported Model:**
   ```bash
   ollama pull qwen2.5:1.5b
   ```
   *(Also compatible with `llama3.2` and `phi3`.)*
3. **Allow Browser CORS When Serving via `run_app.py`:**
   - **Linux / macOS:**
     ```bash
     OLLAMA_ORIGINS="*" ollama serve
     ```
   - **Windows (PowerShell):**
     ```powershell
     $env:OLLAMA_ORIGINS="*"
     ollama serve
     ```

*Note: If Ollama is unreachable, the workstation surfaces **`OLLAMA OFFLINE -> RULE FALLBACK`** and continues operating cleanly with deterministic guideline rules (`< 2 ms`).*

---

## 2. Project Structure & Learning Resources

> **New to the codebase?** Start with **[`docs/CODE_ARCHITECTURE.md`](docs/CODE_ARCHITECTURE.md)** for the full end-to-end architecture diagram, offline Python pipeline run order, browser `renderCurrentState()` call graph, exported module APIs, and Page 1–4 UI mapping.

```
AI_passport_Sepsis_CDS/
├── app/                                      # Client-side 4-stage clinical workstation (zero build step)
│   ├── index.html                            # 4-page progressive workflow UI, state orchestration & Dev Telemetry
│   ├── css/
│   │   └── styles.css                        # Viewport-fitted 4-page clinical styling & high-contrast themes
│   ├── js/
│   │   ├── sofaEngine.js                     # 5-organ deterministic SOFA, Sepsis-3 status & clinical trigger tags
│   │   ├── predictiveModel.js                # Causal 79->261D 5-fold PLE-ResNet 6h forecaster + Platt + risk drivers
│   │   ├── contraindications.js              # 8 deterministic renal, hepatic, & hemodynamic safety rules
│   │   ├── vectorSearch.js                   # Python-parity 384-d query vectorizer + hybrid cosine & BM25 fusion
│   │   ├── whatIfSimulator.js                # Heuristic fluid/norepinephrine/vasopressin MAP & overload simulator
│   │   ├── clinicalCharts.js                 # Clickable SVG MAP/lactate, SOFA progression & simulator gauge charts
│   │   ├── llmSynthesis.js                   # Rule composer, Ollama SBAR streaming (/api/ollama/localhost) & Copilot
│   │   ├── benchmarkSuite.js                 # In-browser 25-patient / 1,313-hour live query audit suite
│   │   ├── markdownRenderer.js               # Consultation formatting, 5-drug dosing table & citation badges
│   │   ├── tourGuide.js                      # 8-step interactive guided workflow walkthrough
│   │   └── authService.js                    # Local browser demo role switcher (not production access control)
│   └── data/
│       ├── knowledge_index.json              # 165 curated & SSC-2021 section chunks + 384-d unit vectors
│       ├── physionet_cohort.json             # 25 longitudinal PhysioNet 2019 ICU trajectories (1,313 hours)
│       ├── predictive_model.json             # 5-Fold PLE-ResNet weights, PLE bins, Platt coeffs & test metrics
│       ├── scaler.json                       # Full-cohort physiological mean/SD normalization parameters
│       └── colleague_cohort.json             # 24 extracted partner ICU windows (de-standardized + progress notes)
│
├── docs/
│   ├── CODE_ARCHITECTURE.md                  # Learner's guide: build order, runtime call graph & module APIs
│   └── ENGINEERING_ARCHITECTURE_LOG.md       # System lineage, mathematical equations & quantitative logs
│
├── notebooks/
│   └── kaggle-sepsis-predictive-model.ipynb  # Kaggle training notebook for the 5-Fold PLE-ResNet forecaster
│
├── tests/                                    # Automated unit, contract & Python-to-Node parity suite (21 tests)
│   ├── test_clinical_engine.py               # 13 tests: SOFA boundaries, lactate conversion, safety gates, KB & cohort
│   ├── test_integrations.py                  # 4 tests: scaler, partner cohort, model artifact & 384-d JS vector parity
│   └── test_predictive_parity.py             # 4 tests: Python-vs-Node PLE-ResNet, Platt calibration & threshold parity
│
├── scripts/                                  # Offline data, KB indexing, model training & validation scripts
│   ├── curate_physionet_cohort.py            # Extracts 25 archetype stays (6/6/6/7) with 6h LOCF staleness flags
│   ├── build_curated_knowledge_chunks.py     # Builds 51 curated SSC-2021, Sepsis-3 & drug dosing chunks
│   ├── build_full_knowledge_base.py          # Adds 114 parsed SSC-2021 XML section chunks (165 total chunks)
│   ├── generate_vector_index.py              # Computes deterministic 384-d vectors (SHA-256 + MD5 + 15 anchors)
│   ├── build_scaler_and_colleague_data.py    # Builds scaler.json + colleague_cohort.json from raw PSV files
│   ├── export_kaggle_realtime_dataset.py     # Exports 3,998-patient real-time training dataset
│   ├── train_predictive_model.py             # Trains 5-Fold PLE-ResNet + L2 LogReg baseline + Platt calibration
│   ├── test_server.py                        # HTTP static server & JSON endpoint smoke test
│   └── run_benchmarks.py                     # Standalone CLI 25-patient / 1,313-hour audit suite
│
├── data/
│   ├── scaler.json                           # Cohort mean/SD parameters shared across Python pipelines
│   ├── raw_guidelines/                       # SSC 2021 (PMC8486643) & Sepsis-3 (PMC4968574) XML sources
│   └── curated/                              # Curated JSON outputs generated by scripts/
│
├── .github/workflows/
│   ├── ci.yml                                # JS syntax check (11 modules), 21 unit/parity tests, server & audit
│   └── deploy.yml                            # GitHub Pages static deployment of app/
│
├── Dockerfile                                # Nginx Alpine static app + healthcheck
├── docker-compose.yml                        # App + Ollama + automatic qwen2.5:1.5b init service
├── nginx.conf                                # Nginx config with gzip + /api/ollama/ reverse proxy
├── run_app.py                                # Single-command Python standard library server launcher
└── pyproject.toml                            # Python project configuration
```

### Tier 1 Early Warning (6-Hour Predictive Model) & Partner Cohort Integration
Alongside deterministic Sepsis-3 SOFA scoring, the workstation runs a browser-native **`5-Fold PLE-ResNet`** neural ensemble (`app/js/predictiveModel.js` + `app/data/predictive_model.json`) trained strictly with causal lookbacks (`3,998` ICU patients, `155,406` patient-hours; `2,798` train / `600` validation / `600` held-out test):
* **Feature Pipeline (`79` Causal Features -> `261D` PLE):** Raw vitals/labs, shock indices, clinical hinges, measurement cadence timers, personalized baseline deviations, 6h/12h rolling dynamics, lab deltas, and partial acuity proxies (`qSOFA`, `SIRS`, `SOFA`, `NEWS2`) encoded via quantile piecewise-linear encoding (PLE) plus missingness indicators.
* **Platt-Calibrated Two-Tier Alerting:** Validation-fitted Platt scaling (`a = 0.495428`, `b = -2.313451`) drives calibrated thresholds—**Watchlist (`>= 2.92%`)** and **Critical Action (`>= 6.98%`)**—with **2-of-3-hour sustained confirmation** to curb transient false alarms.
* **Held-Out Test Metrics (`N = 600` patients, `23,629` hours):** `0.8227` hourly AUROC (`0.7931` L2 LogReg), `0.8269` patient-level AUROC, `0.092` hourly AUPRC (`4.3x` baseline lift), `0.4527` patient AUPRC, `0.5322` PhysioNet Utility Score, `0.0014` ECE (`0.0202` Brier), `0.9511` specificity (`4.79 FP / 100h`), `50/54` Watchlist capture within 24h, `13.5h` median Critical lead time, and `0.9231` specificity / `0.3731` PPV on 2-of-3h sustained confirmation.
* **Explainability & Partner Cohort Bridge:** Single-feature ablation ranks **Top Risk Drivers** on Page 1. Full-cohort `scaler.json` de-standardizes `24` clinical partner trajectories (`colleague_cohort.json`) back into clinical units alongside a **`Partner / Colleague Note`** tab inside Page 4.

---

## 3. Clinical Synthesis & Hybrid Retrieval Architecture

All patient state retrieval runs locally inside the browser across `165` indexed passages using Python-parity 384-d query vectorization (`0.00000` maximum deviation across all `165` chunks):
- **Bedside Consultation Retrieval (`LocalVectorIndex.search`):** Combines live `buildBedsideQueryText()` vectors with active triggers via `0.65 * cosine + 0.35 * tagScore` to ground the 4-stage care plan and **Citation Inspector**.
- **Interactive Copilot Q&A (`searchByQueryAndTriggers`):** Powers **`Ask Clinical AI`** on Page 4 using tri-signal fusion (`0.45 * BM25_norm + 0.35 * cosine + 0.20 * tagScore`) with clinical synonym expansion.

Three inference options appear in the header selector:
1. **`Standard CDS (Verified Rules)` — Default (`EXTRACTIVE_RAG`):** Instant deterministic guideline template and 5-drug dosing tables (`< 2 ms`) badged **`DETERMINISTIC RULE ENGINE`**.
2. **`Local AI Hybrid (Ollama)` (`OLLAMA`):** Renders deterministic orders immediately while concurrently streaming a 3-bullet advisory SBAR synthesis (`HYBRID: AI SBAR + RULE SAFETY`, `45s` timeout) and real-time **`Ask Clinical AI`** Q&A (`60s` timeout) via `/api/ollama` reverse proxy or localhost `11434` (`qwen2.5:1.5b`, `llama3.2`, `phi3`), with automatic **`OLLAMA OFFLINE -> RULE FALLBACK`** failover.
3. **`WebGPU Neural (Rules Fallback)` (`WEBGPU`):** Probes browser `navigator.gpu` availability and safely falls back to the deterministic rule engine (local WebLLM weights are not bundled).

---

## 4. Automated Verification & Validation Benchmark

### Run the Unit, Parity & Server Test Suite (`21` Tests):
Checks all 11 client ES6 modules, deterministic clinical rules, cohort contracts, static HTTP serving, and exact numerical parity between Python and Node.js for both the 384-d vectorizer (`< 10^-5`) and 5-fold PLE-ResNet (`< 10^-4`):

```bash
node --check app/js/predictiveModel.js
node --check app/js/vectorSearch.js
python -m unittest discover -s tests -v
python scripts/test_server.py
```

### Run the 25-Patient Longitudinal Benchmark (`1,313` ICU Hours):
```bash
python scripts/run_benchmarks.py
```

| Audit Metric | Clinical Target | Measured Result | Evaluation Scope |
| :--- | :--- | :--- | :--- |
| **Deterministic SOFA & Rule Pass Rate** | 100% | **100.0%** | 5 implemented organs (no GCS/urine in cohort) |
| **Hybrid Guideline Retrieval Precision@3** | &ge; 92% | **100.0% (CLI) / 98.8% (Browser)** | Live 384-d query vectors across 1,313 hours |
| **Contraindication Recall (AKI / Toxicity)** | 100% | **100.0%** | 0 missed renal/neurotoxicity alerts |
| **In-Browser Retrieval Latency** | &lt; 10 ms | **0.31 ms (Chrome V8)** | Mean retrieval latency per ICU record |
| **Protected Health Information Egress** | 0 Bytes | **0 Bytes** | All computation local to browser / localhost |
