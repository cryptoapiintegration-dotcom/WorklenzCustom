import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';

import LoginPage from '../LoginPage';
import { resetPublicConfigForTests } from '@/hooks/usePublicConfig';
import { login } from '@/features/auth/authSlice';

const getConfig = vi.hoisted(() => vi.fn());
vi.mock('@/api/public-config/public-config.api.service', () => ({
  publicConfigApiService: { getConfig },
}));

// Mock dependencies
vi.mock('@/features/auth/authSlice', () => ({
  login: vi.fn(),
  verifyAuthentication: vi.fn(),
}));

vi.mock('@/features/user/userSlice', () => ({
  setUser: vi.fn(),
}));

vi.mock('@/utils/session-helper', () => ({
  setSession: vi.fn(),
  getUserSession: vi.fn().mockReturnValue(null),
}));

vi.mock('@/utils/errorLogger', () => ({
  default: {
    error: vi.fn(),
  },
}));

vi.mock('@/hooks/useMixpanelTracking', () => ({
  useMixpanelTracking: () => ({
    trackMixpanelEvent: vi.fn(),
  }),
}));

vi.mock('@/hooks/useDoumentTItle', () => ({
  useDocumentTitle: vi.fn(),
}));

vi.mock('@/services/alerts/alertService', () => ({
  default: {
    error: vi.fn(),
  },
}));

// Mock navigation
const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

// Mock dispatch
const mockDispatch = vi.fn();
vi.mock('@/hooks/useAppDispatch', () => ({
  useAppDispatch: () => mockDispatch,
}));

// Setup i18n for testing
i18n.init({
  lng: 'en',
  resources: {
    en: {
      'auth/login': {
        headline: 'Welcome back',
        headerDescription: 'Log in to your Worklenz workspace.',
        signInWithLabel: 'Sign in with',
        orText: 'or',
        emailLabel: 'Email',
        emailPlaceholder: 'you@company.com',
        emailRequired: 'Please enter your email!',
        nextButton: 'Next',
        changeEmailLink: 'Change',
        passwordLabel: 'Password',
        passwordPlaceholder: 'Enter your password',
        passwordRequired: 'Please enter your password!',
        loginButton: 'Log in',
        signupButton: 'Sign up',
        forgotPasswordButton: 'Forgot password?',
        signInWithGoogleButton: 'Google',
        signInWithAppleButton: 'Apple',
        dontHaveAccountText: "Don't have an account?",
        bySigningInText: 'By signing in, you understand and agree to our',
        andText: 'and',
        termsOfServiceLink: 'Terms of Service',
        privacyPolicyLink: 'Privacy Policy',
        successMessage: 'Login successful!',
        'validationMessages.email': 'Please enter a valid email!',
        'validationMessages.password': 'Password must be at least 8 characters!',
        'errorMessages.loginErrorTitle': 'Login Failed',
        'errorMessages.loginErrorMessage': 'Invalid email or password',
      },
    },
  },
});

// Create test store
const createTestStore = (initialState: any = {}) => {
  return configureStore({
    reducer: {
      auth: (state = { isLoading: false, ...initialState.auth }) => state,
      user: (state = {}) => state,
      themeReducer: (state = { mode: 'light' }) => state,
    },
  });
};

const renderWithProviders = (component: React.ReactElement, initialState: any = {}) => {
  const store = createTestStore(initialState);
  return render(
    <Provider store={store}>
      <BrowserRouter>
        <I18nextProvider i18n={i18n}>{component}</I18nextProvider>
      </BrowserRouter>
    </Provider>
  );
};

// Advances the form from the email step to the password step
const goToPasswordStep = async (
  user: ReturnType<typeof userEvent.setup>,
  email = 'test@example.com'
) => {
  const emailInput = screen.getByPlaceholderText('you@company.com');
  await user.type(emailInput, email);

  const nextButton = screen.getByRole('button', { name: 'Next' });
  await waitFor(() => expect(nextButton).toBeEnabled());
  await user.click(nextButton);

  await waitFor(() => {
    expect(screen.getByPlaceholderText('Enter your password')).toBeInTheDocument();
  });
};

describe('LoginPage public signup lockdown', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getConfig.mockReset();
    resetPublicConfigForTests();
    vi.stubEnv('VITE_API_URL', 'http://localhost:3000');
    mockDispatch.mockReturnValue({ unwrap: vi.fn().mockResolvedValue({ authenticated: false }) });
  });

  it('shows the Sign up link when public signup is enabled', async () => {
    getConfig.mockResolvedValue({ disable_public_signup: false, disable_team_creation: false });
    renderWithProviders(<LoginPage />);
    await waitFor(() => expect(getConfig).toHaveBeenCalled());
    expect(screen.getByText('Sign up').closest('a')).toHaveAttribute('href', '/auth/signup');
    expect(screen.getByText("Don't have an account?")).toBeInTheDocument();
  });

  it('shows the Sign up link when the config request fails', async () => {
    getConfig.mockRejectedValue(new Error('network'));
    renderWithProviders(<LoginPage />);
    await waitFor(() => expect(getConfig).toHaveBeenCalled());
    expect(screen.getByText('Sign up')).toBeInTheDocument();
  });

  it('hides the Sign up link when public signup is disabled', async () => {
    getConfig.mockResolvedValue({ disable_public_signup: true, disable_team_creation: false });
    renderWithProviders(<LoginPage />);
    await waitFor(() => expect(screen.queryByText('Sign up')).not.toBeInTheDocument());
    expect(screen.queryByText("Don't have an account?")).not.toBeInTheDocument();
    // Login itself is unaffected.
    expect(screen.getByPlaceholderText('you@company.com')).toBeInTheDocument();
  });

  it('keeps the Sign up link when only team creation is disabled', async () => {
    getConfig.mockResolvedValue({ disable_public_signup: false, disable_team_creation: true });
    renderWithProviders(<LoginPage />);
    await waitFor(() => expect(getConfig).toHaveBeenCalled());
    expect(screen.getByText('Sign up')).toBeInTheDocument();
  });
});
