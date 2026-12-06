# JTEC Academic Platform

An open-source, production-deployed academic infrastructure built for students and faculty of **Jhenaidah Textile Engineering College (JTEC)**, affiliated with **BUTEX**, designed to be easily self-hosted by resource-constrained public engineering colleges.

**Live Production:** [jtec-academic-platform.vercel.app](https://jtec-academic-platform.vercel.app)

## Core Architecture & Features

- **Zero-Cost Multi-Cloud Storage Router:** Dynamically routes uploads across **Cloudflare R2** (with an automated 9.5 GB free-tier hard lock), **Backblaze B2** (with an 80% daily bandwidth failover), and **Supabase Storage** using per-section size cutoffs, client-side compression, and a real-time 3-node glowing cloud route visualizer.
- **Google Drive-Style Question Bank:** Supports Previous Year Board Questions and Class Test (CT) papers with nested folders, duplicate-slot prevention, and department/term filtering.
- **AI-Powered Academic Workflows:**
  - **AI Vision OCR to Clean A4 PDF:** Converts raw mobile photos of exam papers into clean, copyable A4 PDFs.
  - **Smart PDF Auto-Fill:** Samples uploaded PDFs to automatically generate titles, topics, and descriptions.
  - **Bilingual Notice Highlights:** Generates concise English and Bengali AI summaries for official notices and attachments.
- **Role-Based Governance & Telemetry:** Verified student onboarding, admin approval queues, targeted notice notifications, and a Super Admin dashboard for live storage/bandwidth monitoring and routing rules.

## Tech Stack

- **Framework:** Next.js (App Router), React, TypeScript, Tailwind CSS
- **Backend & Auth:** Supabase (PostgreSQL, Row-Level Security, Storage)
- **Object Storage:** Cloudflare R2, Backblaze B2 (S3-compatible presigned URLs)
- **Deployment:** Vercel

## License

Licensed under the [MIT License](./LICENSE).