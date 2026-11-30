# Hasael

Hasael is a full-stack web application built with a scalable architecture, with separate frontend and backend applications maintained in a single repository.

## Tech Stack

### Backend
- NestJS
- TypeScript
- PostgreSQL
- Prisma ORM

### Frontend
- Planned

## Project Structure

```text
hasael/
├── client/
├── server/
│   ├── prisma/
│   ├── src/
│   │   └── generated/
│   ├── .env.example
│   ├── package.json
│   └── prisma7.config.ts
├── .gitignore
└── README.md
```

## Getting Started

### Prerequisites

Make sure you have the following installed:

- Node.js
- npm
- PostgreSQL

### 1. Clone the Repository

```bash
git clone https://github.com/MohamedNasr18/hasael.git
cd hasael
```

### 2. Backend Setup

Navigate to the backend directory:

```bash
cd server
```

Install dependencies:

```bash
npm install
```

### 3. Environment Configuration

Create a `.env` file inside the `server` directory and configure your database connection:

```env
DATABASE_URL="postgresql://USERNAME:PASSWORD@localhost:5432/hasael?schema=public"
```

Replace the placeholders with your PostgreSQL credentials and database name.

### 4. Database Setup

Apply the existing Prisma migrations:

```bash
npx prisma7 migrate dev
```

Generate the Prisma Client:

```bash
npx prisma7 generate
```

### 5. Run the Backend

Start the development server:

```bash
npm run start:dev
```

The NestJS application will be available at:

```text
http://localhost:3000
```

## Development

The project follows a monorepo structure, allowing the frontend and backend to be developed and maintained independently while sharing the same repository.

Each application has its own dependencies, configuration, and deployment process.

## License

This project is currently private and is not licensed for redistribution.