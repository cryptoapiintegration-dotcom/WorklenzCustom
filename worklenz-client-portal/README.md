# Worklenz Client Portal

A separate React Vite application for the Worklenz client portal, built with modern technologies and best practices.

## Features

- **Modern Tech Stack**: React 19, TypeScript, Vite, Ant Design
- **State Management**: Redux Toolkit with RTK Query for efficient data fetching
- **Routing**: React Router v7 with protected routes
- **UI Framework**: Ant Design with dark/light theme support
- **Type Safety**: Full TypeScript implementation
- **Responsive Design**: Mobile-first approach
- **Authentication**: Client token-based authentication

## Project Structure

```
src/
├── components/          # Reusable UI components
│   ├── layout/         # Layout components
│   ├── dashboard/      # Dashboard-specific components
│   ├── services/       # Services components
│   ├── requests/       # Request components
│   ├── projects/       # Project components
│   ├── invoices/       # Invoice components
│   ├── settings/       # Settings components
├── pages/              # Page components
├── store/              # Redux store configuration
│   ├── api.ts         # RTK Query API slice
│   ├── slices/        # Redux slices
├── hooks/              # Custom React hooks
├── services/           # API services
├── types/              # TypeScript type definitions
├── utils/              # Utility functions
├── styles/             # Global styles
└── assets/             # Static assets
```

## Getting Started

### Prerequisites

- Node.js 22.12.0 or newer (matches the Dockerfile and CI)
- npm or yarn

### Installation

1. Install dependencies:
```bash
npm install
```

2. Optionally create an environment file (the defaults already point at the local backend):
```bash
cp .env.example .env
# VITE_API_BASE_URL=http://localhost:3000/api/client-portal
# VITE_APP_VERSION and VITE_APP_LAST_UPDATED are shown in Settings > Help > About
```

3. Start development server:
```bash
npm run dev
```

The application will be available at `http://localhost:5174`. Start the backend (`http://localhost:3000`) first; see the [root README](../README.md#manual-installation).

### Build for Production

```bash
npm run build
```

The build runs `tsc && vite build` and writes to `dist/` (or `VITE_BUILD_OUTDIR` if set). `VITE_*` values are baked in at build time.

### Preview Production Build

```bash
npm run preview
```

## API Integration

The client portal uses RTK Query for efficient data fetching and caching. All API endpoints are defined in `src/store/api.ts` and include:

- **Dashboard**: Statistics and overview data
- **Services**: Available services listing
- **Requests**: Service request management
- **Projects**: Project tracking and details
- **Invoices**: Invoice management and payments
- **Chats**: Real-time communication
- **Settings**: User preferences and configuration
- **Profile**: User profile management
- **Notifications**: System notifications

## Authentication

The client portal uses a token-based authentication system:

1. Clients receive a unique token for accessing the portal
2. Token is stored in localStorage and included in API requests
3. Protected routes automatically redirect to login if not authenticated
4. Token expiration is handled gracefully

## Theme Support

The application supports both light and dark themes:

- Theme preference is stored in localStorage
- Automatic theme switching via user menu
- Consistent styling across all components

## Development

### Adding New Pages

1. Create a new page component in `src/pages/`
2. Add the route to `src/App.tsx`
3. Add menu item to `src/components/layout/ClientLayout.tsx`

### Adding New API Endpoints

1. Add the endpoint to `src/store/api.ts`
2. Export the generated hooks
3. Use the hooks in your components

### Styling

- Use Ant Design components for consistency
- Follow the design system tokens
- Support both light and dark themes
- Use CSS-in-JS or SCSS for custom styles

## Deployment

### Docker

The Docker image is defined in `worklenz-client-portal/Dockerfile` (Node 22, `serve -s dist -l 5174`). `VITE_API_BASE_URL` is a build argument because the app has no runtime environment shim; it is baked in at build time. From the repository root, `docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build client-portal` builds and runs the portal from source (see [LOCAL_DEVELOPMENT.md](../LOCAL_DEVELOPMENT.md)).

### Environment Variables

- `VITE_API_BASE_URL`: Backend client-portal API URL (default `http://localhost:3000/api/client-portal`; the Docker build default is `http://backend:3000/api/client-portal`)
- `VITE_APP_VERSION`, `VITE_APP_LAST_UPDATED`: shown in Settings > Help > About

## Contributing

1. Follow the existing code structure
2. Use TypeScript for all new code
3. Add proper error handling
4. Include loading states
5. Test on both light and dark themes
6. Ensure responsive design

## License

This project is part of the Worklenz open-source project.
