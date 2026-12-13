# BosesBantay - Web Admin Portal

Welcome to the **BosesBantay Web Admin Portal**, the centralized administrative dashboard for managing incidents, emergency alerts, resident accounts, digital blotters, and GIS mapping visualizations. 

This repository contains the front-end dashboard built with React and Vite, integrated directly with **Supabase** for secure authentication, real-time database management, and trigger-based profile synchronization.

---

## Technology Stack
* **Framework**: React.js (built with Vite)
* **Styling**: Tailwind CSS
* **Database & Auth**: Supabase (PostgreSQL + Supabase Auth)
* **State Management**: React Context API (`AuthContext`, `DataContext`)

---

## Local Setup Instructions

Follow these steps to set up the project locally on your machine:

### 1. Prerequisites
Ensure you have the following installed on your machine:
* [Node.js](https://nodejs.org/) (v18.0.0 or higher recommended)
* [Git](https://git-scm.com/)

### 2. Clone the Repository
```bash
git clone [https://github.com/Alttabs25/BosesBantay-Web-Admin.git](https://github.com/Alttabs25/BosesBantay-Web-Admin.git)
cd BosesBantay-Web-Admin
```

### 3. Install Dependencies
```bash
npm install
```

### 4. Set Up Local Configuration

The Web Admin, mobile app, and local chatbot backend use one private shared env file outside the repositories: `C:\Users\Paul Braganza\Downloads\BOSES BANTAY\.env`. Copy [`docs/local-stack.env.example`](docs/local-stack.env.example) there and fill in values locally. The local Web Admin loads only `BB_SUPABASE_URL` and `BB_SUPABASE_ANON_KEY` into its browser configuration; the Supabase service-role key is passed only to the local Python adapter.

The shared file is ignored by Git because it lives outside the repositories. For a different location set `BOSES_BANTAY_ENV_FILE`. Vercel and EAS builds cannot read your local file; configure their public variables and server secrets separately in hosting dashboards. See [`docs/project-migration.md`](docs/project-migration.md).
### 5. Create a Pull Request (PR)
1. Open the [BosesBantay-Web-Admin GitHub repository](https://github.com/Alttabs25/BosesBantay-Web-Admin).
2. Click the green **Compare & pull request** button next to your branch.
3. Add a short note about what you changed.
4. Set the base branch to `main` and click **Create pull request** so the team can review and merge it.

---

##  Key Folders & Files
* `src/context/AuthContext.jsx`: Handles user authentication sessions, login/logout states, password resets, and admin registrations.
* `src/context/DataContext.jsx`: Connects frontend data requests (incidents, users, blotters) to Supabase tables.
* `src/pages/UserAccounts.jsx`: Contains the portal accounts management interface (verifications, suspensions, role upgrades).
* `src/pages/AuditLogs.jsx`: Handles the paginated compliance tracking viewer.
