# Code Architecture & Developer Learning Guide

This guide explains **how the codebase is organized**, **how data flows from offline Python scripts into the browser**, and **how every JavaScript module collaborates at runtime**. If you are cloning this repository to learn how the clinical decision support (CDS) workstation works internally, read this document alongside [README.md](../README.md).

---

## 1. End-to-End Architecture Flow

```mermaid
flowchart LR
  subgraph Offline["1. Offline Python Pipelines (scripts/)"]
    A["PhysioNet 2019 PSV + XML Guidelines"] --> B["curate_physionet_cohort.py -> physionet_cohort.json (25 stays, 1,313h)"]
    A --> C["build_curated_knowledge_chunks.py + build_full_knowledge_base.py (165 chunks)"]
    C --> D["generate_vector_index.py -> knowledge_index.json (384-d unit vectors)"]
    A --> E["train_predictive_model.py -> predictive_model.json (5-Fold PLE-ResNet)"]
    A --> F["build_scaler_and_colleague_data.py -> scaler.json + colleague_cohort.json"]
  end

  subgraph Browser["2. Client-Side Browser Workstation (app/ — 0 Bytes PHI Sent Externally)"]
    G["app/index.html (4-Stage Progressive Workflow)"] --> H["sofaEngine.js (5-Organ SOFA + Sepsis-3 + Triggers)"]
    G --> I["predictiveModel.js (79 Causal Features -> 261-d PLE -> 6h Risk + Drivers)"]
    G --> J["whatIfSimulator.js + contraindications.js (Sliders + 8 Safety Gates)"]
    H --> K["vectorSearch.js (Live 384-d Query Vector + BM25 Hybrid Search)"]
    I --> L["clinicalCharts.js (MAP, Lactate & SOFA Trajectories)"]
    K --> M["llmSynthesis.js (Deterministic Rules + Optional Local Ollama SBAR / Copilot)"]
    M --> N["markdownRenderer.js (Citation Pills & Verifiable Excerpt Inspector)"]
  end

  D --> K
  B --> G
  F --> G
  E --> I
```

---

## 2. Offline Python Pipeline Order (`scripts/`)

All browser JSON data assets live in `app/data/` (with matching curated snapshots under `data/curated/`). To regenerate assets from scratch in order:

| Stage | Script | Inputs | Outputs | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| **1. Data Fetch** | `scripts/download_all_clinical_data.py`, `scripts/download_sources.py`, `scripts/fetch_more_patients.py` | PhysioNet S3 / PubMed Central / openFDA | `data/physionet_2019/raw_psv/*.psv`, `data/raw_guidelines/*.xml` | Downloads de-identified ICU trajectories and SSC-2021 / Sepsis-3 XML |
| **2. Cohort Curation** | `scripts/curate_physionet_cohort.py` | Raw PSV files | `data/curated/physionet_cohort.json` (synced to `app/data/`) | Curates 25 archetype stays (`1,313` hrs) with 6h LOCF staleness flags, baseline defaults, and dual-unit lactate conversion |
| **3. Partner Scaler Bridge** | `scripts/build_scaler_and_colleague_data.py` | Raw PSV files + partner trajectory zips | `data/scaler.json`, `app/data/scaler.json`, `app/data/colleague_cohort.json` | Computes empirical cohort mean/SD across 23 physiological variables and de-standardizes 24 external ICU windows + clinical notes |
| **4. Knowledge Assembly** | `scripts/build_curated_knowledge_chunks.py` -> `scripts/build_full_knowledge_base.py` | Hard-coded clinical protocols + SSC-2021 XML | `knowledge_chunks_raw.json` (51) -> `knowledge_base_full.json` (165) | Combines 51 curated bundle/dosing rules with 114 parsed SSC-2021 section passages (`<= 180` words each) |
| **5. Vector Indexing** | `scripts/generate_vector_index.py` | `knowledge_base_full.json` | `knowledge_index.json` (`165` chunks, `384-d`) | Generates normalized 384-d vectors via SHA-256 word unigrams, MD5 char trigrams, 15 concept keyword blocks, and trigger boosts |
| **6. Predictive Training** | `scripts/export_kaggle_realtime_dataset.py`, `scripts/train_predictive_model.py`, `notebooks/kaggle-sepsis-predictive-model.ipynb` | `3,998` ICU stays (`155,406` hrs) | `app/data/predictive_model.json` (`1.45 MB`) | Computes 79 causal features, fits 5-fold PLE-ResNet + L2 LogReg comparator + Platt scaling, and exports weights & metrics |
| **7. Audit & Smoke Test** | `scripts/test_server.py`, `scripts/run_benchmarks.py` | Live app HTTP + curated JSON | Terminal pass/fail + cohort metrics | Verifies HTTP serving, live 384-d vector retrieval Precision@3 (`100.0%` CLI), and Contraindication Recall (`100.0%`) |

> **Note on exploration scripts:** Additional helper utilities in `scripts/` (`analyze_physionet_cohort.py`, `dump_sections.py`, `dump_sepsis3.py`, `extract_ssc_recommendations.py`, `fetch_sample_patient.py`, `inspect_drug_labels.py`, `inspect_guidelines.py`, `inspect_xml_tags.py`, `list_section_titles.py`, `test_markdown.mjs`, `test_urls.py`) were used for one-off inspection and are not required to run the app.

---

## 3. Browser Runtime Execution Flow (`app/index.html`)

The frontend requires **zero build step** (native browser ES6 modules). On `DOMContentLoaded`:
1. `AuthService` initializes demo/role state (`authService.js`) and `TourGuide` prepares the 8-step tour (`tourGuide.js`).
2. `LocalVectorIndex.load("data/knowledge_index.json")` loads all 165 chunks into memory (`vectorSearch.js`).
3. `ClinicalSynthesizer` checks WebGPU adapter presence (`navigator.gpu`) and non-blockingly probes local Ollama endpoints (`/api/ollama`, `http://localhost:11434`, `http://127.0.0.1:11434`) (`llmSynthesis.js`).
4. `SepsisPredictiveEngine` initializes from `app/data/predictive_model.json` (`predictiveModel.js`).
5. `loadPhysioNetCohort()` fetches `physionet_cohort.json` + `colleague_cohort.json`, populates the selector, and calls `onPatientSelect("p000203", false)` -> **`renderCurrentState()`**.

### What Happens Inside `renderCurrentState()` on Every Patient, Hour, or What-If Change

1. **Read Telemetry & Inputs:** Reads hourly `vitals`, `labs`, and `stale_labs` plus Page 3 slider/checkbox states (`fluidSlider`, `norepiSlider`, `checkVaso`, and 5 antimicrobial checkboxes).
2. **Score Organs & Status (`sofaEngine.js`):** Calls `calculateSofaScores(vitals, labs, { norepinephrine })` and `classifySepsisStatus(...)`.
3. **Predict 6-Hour Risk (`predictiveModel.js`):** Calls `predictiveEngine.predict(activePatient, activeHourIndex)` across history `0..activeHourIndex`, updating risk tier, 2-of-3h sustained confirmation, and zero-baseline ablation risk driver chips.
4. **Simulate Interventions (`whatIfSimulator.js`):** Calls `simulateHemodynamics(vitals, labs, interventions)` and updates simulated MAP, lactate projection, and pulmonary overload risk.
5. **Check Organ Safety Gates (`contraindications.js`):** Calls `evaluateContraindications(vitals, labs, sofa, selectedDrugs, interventions)` across 8 rules and renders Critical Hazard / Caution cards.
6. **Build Live Query & Retrieve Evidence (`vectorSearch.js`):** Calls `extractActiveTriggers(...)` and `buildBedsideQueryText(...)`, vectorizes the live clinical query in browser (`computeClinicalVector()`), and calls `vectorIndex.search(bedsideQueryText, activeTriggers, 4)` using `0.65 * cosine + 0.35 * tagScore`.
7. **Synthesize Consultation Note & Copilot Context (`llmSynthesis.js`):** Calls `renderSynthesis(...)` (immediate deterministic rule note under green `DETERMINISTIC RULE ENGINE` banner, plus concurrent streaming local Ollama SBAR card under purple `HYBRID: AI SBAR + RULE SAFETY` banner when enabled and online) and refreshes `Ask Clinical AI` context (`searchByQueryAndTriggers()`).
8. **Render Interactive Charts (`clinicalCharts.js`):** Re-draws `hemodynamicTrajectorySvg`, `sofaProgressionSvg`, and `simComparisonSvg`; clicking any hour on Page 2 charts jumps timeline state and unlocks Page 3.

---

## 4. Client Module Reference (`app/js/`)

| Module | Primary Exports / Classes | Responsibility & Implementation Notes |
| :--- | :--- | :--- |
| [`sofaEngine.js`](../app/js/sofaEngine.js) | `calculateSofaScores`, `classifySepsisStatus`, `extractActiveTriggers` | Computes 5 organ sub-scores (**Respiration** via `o2sat / fio2` against P/F cutoffs; **Coagulation**; **Liver**; **Cardiovascular** including what-if vasopressor dose; **Renal** via creatinine—CNS/GCS and urine output not in cohort) and emits clinical trigger tags. |
| [`contraindications.js`](../app/js/contraindications.js) | `evaluateContraindications` | Evaluates 8 deterministic rules across **Vancomycin**, **Piperacillin-Tazobactam**, **Cefepime**, **Meropenem**, **Gentamicin**, crystalloid bolus (`>= 30 mL/kg` with `S/F < 250`), high-dose refractory shock (`NE >= 0.25 & MAP < 65`), and hyperbilirubinemia (`>= 2.0 mg/dL`). |
| [`whatIfSimulator.js`](../app/js/whatIfSimulator.js) | `simulateHemodynamics` | Heuristic response equations: fluid MAP gain (`min(14, bolus/30*10)` if `MAP < 65` else `min(6, bolus/30*4)`), norepinephrine gain (`min(35, dose/0.1*8)`), vasopressin (`+6 mmHg`), total capped at `110 mmHg`, `0.85x` lactate factor when target met, and `0–100%` overload score. |
| [`vectorSearch.js`](../app/js/vectorSearch.js) | `LocalVectorIndex`, `computeClinicalVector`, `buildBedsideQueryText` | Browser-native 384-d vectorizer matching Python bit-for-bit (`0.00000` max deviation). Supports bedside hybrid search (`0.65*cos + 0.35*tag`, top 4) and `Ask Clinical AI` tri-signal search (`0.45*BM25 + 0.35*cos + 0.20*tag`) with clinical synonym expansion. |
| [`llmSynthesis.js`](../app/js/llmSynthesis.js) | `ClinicalSynthesizer` | Dual-mode synthesis: deterministic `synthesizeExtractiveNote()` (`EXTRACTIVE_RAG`) and concurrent streaming `OLLAMA` mode (`45s` SBAR / `60s` Copilot timeouts via `/api/ollama` proxy or localhost `11434`, stale-stream cancellation via generation sequence tokens, automatic rule fallback when offline; `WEBGPU` mode probes hardware and falls back to template). |
| [`predictiveModel.js`](../app/js/predictiveModel.js) | `SepsisPredictiveEngine` | Strictly causal `79`-feature extractor (`0..hourIndex`), quantile PLE (`261`-dim encoded input), 5-fold residual MLP ensemble (`neural_network`), L2 LogReg comparison, Platt calibration (`a = 0.495428`, `b = -2.313451`), 2-of-3h sustained check, and single-feature ablation risk drivers. |
| [`clinicalCharts.js`](../app/js/clinicalCharts.js) | `ClinicalChartEngine` | Renders clickable SVG longitudinal MAP/lactate plots, SOFA progression plots, and Page 3 simulated MAP gauges. |
| [`markdownRenderer.js`](../app/js/markdownRenderer.js) | `renderClinicalMarkdown`, `renderAntimicrobialTable` | Formats consultation sections and converts inline `[CHUNK-ID]` tags into clickable citation pills wired to `inspectCitation()`. |
| [`benchmarkSuite.js`](../app/js/benchmarkSuite.js) | `runCohortBenchmark` | In-browser 25-patient / 1,313-hour audit computing live `buildBedsideQueryText()` retrieval Precision@3, Contraindication Recall, and Chrome V8 retrieval latency (`0.31 ms`). |
| [`tourGuide.js`](../app/js/tourGuide.js) | `TourGuide` | Interactive 8-step guided workflow walkthrough (`Page 1 -> Page 4`). |
| [`authService.js`](../app/js/authService.js) | `AuthService` | Local `localStorage` role demonstration accounts (Attending Intensivist, Clinical Pharmacist, Fellow, Academic Reviewer); demonstration convenience only, not production authentication. |

---

## 5. Four-Stage UI Layout (`app/index.html`)

`switchAppMode("workstation" | "benchmark" | "about")` controls top-level views, while `navigateToStepPage(1..4)` advances through four viewport-fitted workstation pages:
- **Page 1 (`#step1Page`):** Vitals, dual-unit labs with `>6h` LOCF staleness badges, 5-organ SOFA scorecard, and Tier 1 6-Hour Sepsis Forecast + drivers.
- **Page 2 (`#step2Page`):** Synchronized MAP/lactate & SOFA trajectory SVGs (`Sepsis-3 Onset` vertical marker + clickable hour scrubber).
- **Page 3 (`#step3Page`):** "What-If" sliders (`fluidSlider`, `norepiSlider`, `checkVaso`), 5-drug checkboxes, hemodynamic gauge, and live 8-rule Organ Safety Gates (`Apply Intervention & View Grounded Treatment Plan`).
- **Page 4 (`#step4Page`):** Left pane (`1-Hr SSC Bundle`, `5-Drug Dosing Matrix`, `Hemodynamic Resuscitation`, `SOFA Organ Breakdown`, `EHR Consult Note` with active `patient_id`, optional `Partner / Colleague Note`, `View All Sections`) + Right pane (`Citation Inspector` + `Ask Clinical AI` Copilot chat).

---

## 6. Verification & Cross-Language Parity (`tests/` + `.github/workflows/ci.yml`)

| Suite | Scope | Direct JS Execution? |
| :--- | :--- | :--- |
| `tests/test_clinical_engine.py` (`13` tests) | SOFA boundaries, lactate conversion, drug safety rules, 165-chunk & 384-d norm integrity, 25-patient cohort structure | Tests Python re-implementations of SOFA/safety rules |
| `tests/test_integrations.py` (`4` tests) | `scaler.json`, `colleague_cohort.json`, `predictive_model.json`, and Python-to-Node `vectorSearch.js` 384-d & hybrid BM25 parity (`< 10^-5`) | **Yes** (spawns Node.js on `app/js/vectorSearch.js`) |
| `tests/test_predictive_parity.py` (`4` tests) | Model JSON integrity, notebook structure, and Python-to-Node `predictiveModel.js` probability/threshold parity (`< 10^-4`) | **Yes** (spawns Node.js on `app/js/predictiveModel.js`) |
| `scripts/test_server.py` | HTTP status & payload verification across `/index.html`, `/data/knowledge_index.json`, `/data/physionet_cohort.json` | Live static HTTP check |
| `scripts/run_benchmarks.py` | CLI 25-patient / 1,313-hour audit using `compute_semantic_vector()` (`100.0%` Prec@3, `100.0%` ContraRecall) | Python parity runner |
