# Madhav Real Estate

Property consultancy and lead-generation web platform built with React, Vite, Tailwind CSS, and Supabase PostgreSQL.

**Live Website:** [madhav-real-estate.pages.dev](https://madhav-real-estate.pages.dev)

---

## Overview & Purpose

Madhav Real Estate provides a responsive property-consultancy web presence with structured customer enquiry capture, Supabase authentication, and an administrative CRM dashboard for managing listings and client leads.

## Key Features (Verified from Source)

- **Public Property & Consultancy Pages:** Client-side routing across `Home`, `Services`, `About`, and `Contact`, plus `LeadFormModal` and `FloatingWhatsApp` components (`src/App.jsx`).
- **Admin CRM & Listings Manager:** Protected `/admin` routes (`Login.jsx`, `Dashboard.jsx`, `PropertiesManager.jsx`, `PropertyForm.jsx`, `EnquiriesManager.jsx`) guarded by `AuthContext.jsx`.
- **PostgreSQL + Row-Level Security:** Versioned SQL migrations (`supabase/migrations/001_initial_schema.sql`, `002_update_enquiries_crm.sql`) defining `admin_users`, `properties`, `is_admin()`, and CRM enquiry schemas.

## Technology Stack

- **Frontend:** React 18, Vite 5, React Router v6, Tailwind CSS v3, Framer Motion, Lucide React
- **Database & Auth:** Supabase (`@supabase/supabase-js`), PostgreSQL with PL/pgSQL Row-Level Security

## Project Structure

```text
├── public/                 # Static assets, robots.txt, sitemap.xml
├── src/
│   ├── components/         # Layout, UI modals, AdminLayout
│   ├── context/            # AuthContext.jsx
│   ├── lib/supabase.js     # Supabase client setup
│   ├── pages/              # Public pages & admin/ CRUD views
├── supabase/migrations/    # SQL schema & RLS policy migrations
├── PROJECT_DOCUMENTATION.md
├── package.json
└── vite.config.js
```

## Installation & Local Setup

```bash
git clone https://github.com/modiprince508-ctrl/Madhav-Real-Estate.git
cd Madhav-Real-Estate
npm install
```

### Environment Configuration

Create a `.env.local` file (ignored by `.gitignore`) with your Supabase project keys:

```env
VITE_SUPABASE_URL=your_supabase_project_url
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
```

### Run Locally

```bash
npm run dev      # Start development server
npm run build    # Production build
npm run preview  # Preview production build
```

## Additional Documentation

See [`PROJECT_DOCUMENTATION.md`](./PROJECT_DOCUMENTATION.md) for detailed architecture and schema notes.

## Deployment

Hosted on Cloudflare Pages at [madhav-real-estate.pages.dev](https://madhav-real-estate.pages.dev).

## Author

Built and maintained by **Prince Modi** — [Portfolio](https://princemodi.vercel.app/) · [GitHub](https://github.com/modiprince508-ctrl)
