import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { Layout } from './components/Layout';
import type { NavTarget } from './components/Navbar';
import { ProtectedRoute } from './components/ProtectedRoute';
import { useAuth } from './hooks/useAuth';
import AdminBusRoutes from './pages/admin/BusRoutes';
import AdminDashboard from './pages/admin/Dashboard';
import AdminUsers from './pages/admin/Users';
import ComplaintBoard from './pages/common/ComplaintBoard';
import ForgotPassword from './pages/common/ForgotPassword';
import Login from './pages/common/Login';
import NotFound from './pages/common/NotFound';
import Profile from './pages/common/Profile';
import ResetPassword from './pages/common/ResetPassword';
import CoordinatorComplaintDetails from './pages/coordinator/ComplaintDetails';
import CoordinatorComplaints from './pages/coordinator/Complaints';
import CoordinatorDashboard from './pages/coordinator/Dashboard';
import CoordinatorFeedback from './pages/coordinator/Feedback';
import StudentCount from './pages/driver/StudentCount';
import DriverTrip from './pages/driver/Trip';
import MessComplaintDetails from './pages/mess/ComplaintDetails';
import MessComplaints from './pages/mess/Complaints';
import MessDemand from './pages/mess/Demand';
import MessDishes from './pages/mess/Dishes';
import MessFeedback from './pages/mess/Feedback';
import MessHome from './pages/mess/Home';
import MessPublishMenu from './pages/mess/PublishMenu';
import MessResults from './pages/mess/Results';
import StudentFeedback from './pages/student/Feedback';
import StudentHome, { type StudentDestination } from './pages/student/Home';
import LiveBus from './pages/student/LiveBus';
import MessMenu from './pages/student/MessMenu';
import RaiseComplaint from './pages/student/RaiseComplaint';
import TrackComplaint from './pages/student/TrackComplaint';
import Voting from './pages/student/Voting';
import WardenComplaintDetails from './pages/warden/ComplaintDetails';
import WardenComplaints from './pages/warden/Complaints';
import WardenDashboard from './pages/warden/Dashboard';
import WardenFeedback from './pages/warden/Feedback';
import { ROLE_HOME_PATHS, type UserRole } from './types';

type AppView =
  | 'root'
  | 'login'
  | 'forgot-password'
  | 'reset-password'
  | 'profile'
  | 'complaint-board'
  | 'student-home'
  | 'live-bus'
  | 'mess-menu'
  | 'voting'
  | 'feedback'
  | 'raise-complaint'
  | 'track-complaint'
  | 'driver-home'
  | 'driver-students'
  | 'mess-home'
  | 'mess-demand'
  | 'mess-dishes'
  | 'mess-results'
  | 'mess-publish'
  | 'mess-complaints'
  | 'mess-complaint-details'
  | 'mess-feedback'
  | 'coordinator-home'
  | 'coordinator-complaints'
  | 'coordinator-complaint-details'
  | 'coordinator-feedback'
  | 'warden-home'
  | 'warden-complaints'
  | 'warden-complaint-details'
  | 'warden-feedback'
  | 'admin-home'
  | 'admin-users'
  | 'admin-buses'
  | 'not-found';

const VIEW_PATHS: Record<AppView, string> = {
  root: '/',
  login: '/login',
  'forgot-password': '/forgot-password',
  'reset-password': '/reset-password',
  profile: '/profile',
  'complaint-board': '/complaint-board',
  'student-home': ROLE_HOME_PATHS.student,
  'live-bus': '/student/bus',
  'mess-menu': '/student/menu',
  voting: '/student/voting',
  feedback: '/student/feedback',
  'raise-complaint': '/student/complaints/new',
  'track-complaint': '/student/complaints/track',
  'driver-home': ROLE_HOME_PATHS.driver,
  'driver-students': '/driver/students',
  'mess-home': ROLE_HOME_PATHS.mess,
  'mess-demand': '/mess/demand',
  'mess-dishes': '/mess/dishes',
  'mess-results': '/mess/results',
  'mess-publish': '/mess/publish',
  'mess-complaints': '/mess/complaints',
  'mess-complaint-details': '/mess/complaints',
  'mess-feedback': '/mess/feedback',
  'coordinator-home': ROLE_HOME_PATHS.coordinator,
  'coordinator-complaints': '/coordinator/complaints',
  'coordinator-complaint-details': '/coordinator/complaints',
  'coordinator-feedback': '/coordinator/feedback',
  'warden-home': ROLE_HOME_PATHS.warden,
  'warden-complaints': '/warden/complaints',
  'warden-complaint-details': '/warden/complaints',
  'warden-feedback': '/warden/feedback',
  'admin-home': ROLE_HOME_PATHS.admin,
  'admin-users': '/admin/users',
  'admin-buses': '/admin/buses',
  'not-found': '/404',
};

const ROLE_HOME_VIEWS: Record<UserRole, AppView> = {
  student: 'student-home',
  driver: 'driver-home',
  mess: 'mess-home',
  coordinator: 'coordinator-home',
  warden: 'warden-home',
  admin: 'admin-home',
};

function parseWardenComplaintId(pathname: string): string {
  const match = pathname.match(/^\/warden\/complaints\/([^/]+)\/?$/);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function parseMessComplaintId(pathname: string): string {
  const match = pathname.match(/^\/mess\/complaints\/([^/]+)\/?$/);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function parseCoordinatorComplaintId(pathname: string): string {
  const match = pathname.match(/^\/coordinator\/complaints\/([^/]+)\/?$/);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function resolveInitialView(): AppView {
  if (
    window.location.hash.includes('type=recovery') ||
    window.location.search.includes('type=recovery')
  ) {
    return 'reset-password';
  }
  const path = window.location.pathname;
  if (path === '/reset-password') return 'reset-password';
  if (path === '/forgot-password') return 'forgot-password';
  if (path === '/login') return 'login';
  if (path === '/profile') return 'profile';
  if (path === '/complaint-board' || path === '/board') return 'complaint-board';
  if (path === '/student') return 'student-home';
  if (path === '/student/bus' || path === '/live-bus') return 'live-bus';
  if (path === '/student/menu' || path === '/mess-menu') return 'mess-menu';
  if (path === '/student/voting' || path === '/voting') return 'voting';
  if (path === '/student/feedback' || path === '/feedback') return 'feedback';
  if (path === '/student/complaints/new') return 'raise-complaint';
  if (path === '/student/complaints/track' || path === '/track-complaint') {
    return 'track-complaint';
  }
  if (path === '/driver/students' || path === '/driver/count') {
    return 'driver-students';
  }
  if (path === '/driver') return 'driver-home';
  if (path === '/mess/demand') return 'mess-demand';
  if (path === '/mess/dishes') return 'mess-dishes';
  if (path === '/mess/results') return 'mess-results';
  if (path === '/mess/publish' || path === '/mess/menu') return 'mess-publish';
  if (parseMessComplaintId(path)) return 'mess-complaint-details';
  if (path === '/mess/complaints') return 'mess-complaints';
  if (path === '/mess/feedback') return 'mess-feedback';
  if (path === '/mess') return 'mess-home';
  if (parseCoordinatorComplaintId(path)) return 'coordinator-complaint-details';
  if (path === '/coordinator/complaints') return 'coordinator-complaints';
  if (path === '/coordinator/feedback') return 'coordinator-feedback';
  if (path === '/coordinator') return 'coordinator-home';
  if (parseWardenComplaintId(path)) return 'warden-complaint-details';
  if (path === '/warden/complaints') return 'warden-complaints';
  if (path === '/warden/feedback') return 'warden-feedback';
  if (path === '/warden') return 'warden-home';
  if (path === '/admin/buses' || path === '/admin/bus-routes') {
    return 'admin-buses';
  }
  if (path === '/admin/users') return 'admin-users';
  if (path === '/admin') return 'admin-home';
  if (path === '/' || path === '') return 'root';
  return 'not-found';
}

export interface RouteSection {
  group: string;
  routes: string[];
}

export const appRouteGroups: RouteSection[] = [
  {
    group: 'common',
    routes: [
      'Login.tsx',
      'ForgotPassword.tsx',
      'ResetPassword.tsx',
      'Profile.tsx',
      'ComplaintBoard.tsx',
      'NotFound.tsx',
    ],
  },
  {
    group: 'student',
    routes: [
      'Home.tsx',
      'LiveBus.tsx',
      'MessMenu.tsx',
      'Voting.tsx',
      'Feedback.tsx',
      'RaiseComplaint.tsx',
      'TrackComplaint.tsx',
    ],
  },
  {
    group: 'driver',
    routes: ['Trip.tsx', 'StudentCount.tsx'],
  },
  {
    group: 'mess',
    routes: [
      'Home.tsx',
      'Demand.tsx',
      'Dishes.tsx',
      'Results.tsx',
      'PublishMenu.tsx',
      'Complaints.tsx',
      'ComplaintDetails.tsx',
      'Feedback.tsx',
    ],
  },
  {
    group: 'coordinator',
    routes: ['Dashboard.tsx', 'Complaints.tsx', 'ComplaintDetails.tsx', 'Feedback.tsx'],
  },
  {
    group: 'warden',
    routes: ['Dashboard.tsx', 'Complaints.tsx', 'ComplaintDetails.tsx', 'Feedback.tsx'],
  },
  {
    group: 'admin',
    routes: ['Dashboard.tsx', 'Users.tsx', 'BusRoutes.tsx'],
  },
];

function getActiveNavTarget(view: AppView): NavTarget {
  if (view === 'live-bus') return 'live-bus';
  if (view === 'mess-menu' || view === 'voting') return 'mess-menu';
  if (view === 'complaint-board') return 'complaint-board';
  if (view === 'driver-students') return 'driver-students';
  if (view === 'mess-demand') return 'mess-demand';
  if (view === 'mess-dishes') return 'mess-dishes';
  if (view === 'mess-results') return 'mess-results';
  if (view === 'mess-publish') return 'mess-publish';
  if (view === 'mess-complaints' || view === 'mess-complaint-details') {
    return 'mess-complaints';
  }
  if (view === 'mess-feedback') return 'mess-feedback';
  if (
    view === 'coordinator-complaints' ||
    view === 'coordinator-complaint-details'
  ) {
    return 'coordinator-complaints';
  }
  if (view === 'coordinator-feedback') return 'coordinator-feedback';
  if (view === 'warden-complaints' || view === 'warden-complaint-details') {
    return 'warden-complaints';
  }
  if (view === 'warden-feedback') return 'warden-feedback';
  if (view === 'admin-users') return 'admin-users';
  if (view === 'admin-buses') return 'admin-buses';
  if (view === 'track-complaint' || view === 'raise-complaint') {
    return 'track-complaint';
  }
  if (view === 'profile') return 'profile';
  if (
    view === 'root' ||
    view === 'login' ||
    view === 'forgot-password' ||
    view === 'reset-password'
  ) {
    return 'login';
  }
  return 'home';
}

export function AppRoutes() {
  const { user, loading, isPasswordRecovery, signOut } = useAuth();
  const [view, setView] = useState<AppView>(resolveInitialView);
  const [trackedCode, setTrackedCode] = useState('');
  const [selectedComplaintId, setSelectedComplaintId] = useState(
    () =>
      parseWardenComplaintId(window.location.pathname) ||
      parseMessComplaintId(window.location.pathname) ||
      parseCoordinatorComplaintId(window.location.pathname)
  );

  const navigate = useCallback((nextView: AppView, replace = false) => {
    const targetPath = VIEW_PATHS[nextView];
    if (window.location.pathname !== targetPath) {
      if (replace) {
        window.history.replaceState({}, '', targetPath);
      } else {
        window.history.pushState({}, '', targetPath);
      }
    }
    setView(nextView);
    window.scrollTo({ top: 0 });
  }, []);

  const openWardenComplaintDetails = useCallback((complaintId: string) => {
    const encoded = encodeURIComponent(complaintId);
    const targetPath = `/warden/complaints/${encoded}`;
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    setSelectedComplaintId(complaintId);
    setView('warden-complaint-details');
    window.scrollTo({ top: 0 });
  }, []);

  const openMessComplaintDetails = useCallback((complaintId: string) => {
    const encoded = encodeURIComponent(complaintId);
    const targetPath = `/mess/complaints/${encoded}`;
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    setSelectedComplaintId(complaintId);
    setView('mess-complaint-details');
    window.scrollTo({ top: 0 });
  }, []);

  const openCoordinatorComplaintDetails = useCallback((complaintId: string) => {
    const encoded = encodeURIComponent(complaintId);
    const targetPath = `/coordinator/complaints/${encoded}`;
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    setSelectedComplaintId(complaintId);
    setView('coordinator-complaint-details');
    window.scrollTo({ top: 0 });
  }, []);

  const navigateRoleHome = useCallback(
    (role: UserRole, replace = false) => {
      navigate(ROLE_HOME_VIEWS[role], replace);
    },
    [navigate]
  );

  const handleUnauthenticated = useCallback(() => {
    navigate('login', true);
  }, [navigate]);

  const handleGoToRoleHome = useCallback(
    (role: UserRole) => {
      navigateRoleHome(role);
    },
    [navigateRoleHome]
  );

  useEffect(() => {
    function handlePopState() {
      setSelectedComplaintId(
        parseWardenComplaintId(window.location.pathname) ||
          parseMessComplaintId(window.location.pathname) ||
          parseCoordinatorComplaintId(window.location.pathname)
      );
      setView(resolveInitialView());
    }
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Automatically direct password recovery links to the Reset Password view.
  useEffect(() => {
    if (isPasswordRecovery && view !== 'reset-password') {
      navigate('reset-password', true);
    }
  }, [isPasswordRecovery, view, navigate]);

  // Redirect authenticated users from / or /login to their role home.
  useEffect(() => {
    if (loading || isPasswordRecovery) return;
    if (view === 'root' || view === 'login') {
      if (user) {
        navigateRoleHome(user.role, true);
      }
    }
  }, [loading, user, isPasswordRecovery, view, navigateRoleHome]);

  function handleStudentNavigate(destination: StudentDestination) {
    navigate(destination);
  }

  function handleNavTarget(target: NavTarget) {
    if (target === 'home') {
      if (user) {
        navigateRoleHome(user.role);
      } else {
        navigate('login');
      }
      return;
    }
    navigate(target);
  }

  async function handleSignOut() {
    await signOut();
    navigate('login', true);
  }

  const backToHomeLabel = user ? 'Back to Home' : 'Back to Sign in';

  function renderBackButton() {
    return (
      <button
        type="button"
        onClick={() => (user ? navigateRoleHome(user.role) : navigate('login'))}
        className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-medium text-indigo-700 hover:text-indigo-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>{backToHomeLabel}</span>
      </button>
    );
  }

  let pageContent;
  switch (view) {
    case 'root':
    case 'login':
      if (loading) {
        pageContent = (
          <div className="flex min-h-[calc(100vh-10rem)] items-center justify-center px-4">
            <div className="flex items-center gap-2.5 text-sm text-slate-600">
              <Loader2 className="h-4 w-4 animate-spin text-indigo-700" aria-hidden="true" />
              <span>Loading session...</span>
            </div>
          </div>
        );
      } else {
        pageContent = (
          <Login
            onSuccess={(signedInUser) => navigateRoleHome(signedInUser.role, true)}
            onForgotPassword={() => navigate('forgot-password')}
          />
        );
      }
      break;
    case 'forgot-password':
      pageContent = <ForgotPassword onBackToLogin={() => navigate('login')} />;
      break;
    case 'reset-password':
      pageContent = (
        <ResetPassword
          onBackToLogin={() => navigate('login')}
          onRequestNewLink={() => navigate('forgot-password')}
        />
      );
      break;
    case 'profile':
      pageContent = (
        <ProtectedRoute
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <div className="space-y-5">
            {renderBackButton()}
            <Profile
              onSignIn={() => navigate('login')}
              onLoggedOut={() => navigate('login', true)}
            />
          </div>
        </ProtectedRoute>
      );
      break;
    case 'complaint-board':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['student', 'mess', 'coordinator', 'warden', 'admin']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <div className="space-y-5">
            {renderBackButton()}
            <ComplaintBoard
              onRaiseComplaint={
                user?.role === 'student'
                  ? () => navigate('raise-complaint')
                  : undefined
              }
              onTrackComplaint={
                user?.role === 'student'
                  ? () => navigate('track-complaint')
                  : undefined
              }
              onOpenComplaintDetails={
                user?.role === 'warden'
                  ? openWardenComplaintDetails
                  : user?.role === 'mess'
                    ? openMessComplaintDetails
                    : user?.role === 'coordinator'
                      ? openCoordinatorComplaintDetails
                      : undefined
              }
            />
          </div>
        </ProtectedRoute>
      );
      break;
    case 'driver-home':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['driver']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <DriverTrip
            onOpenStudentCount={() => navigate('driver-students')}
            onOpenProfile={() => navigate('profile')}
            onSignOut={() => navigate('login', true)}
          />
        </ProtectedRoute>
      );
      break;
    case 'driver-students':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['driver']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <StudentCount onBackToTrip={() => navigate('driver-home')} />
        </ProtectedRoute>
      );
      break;
    case 'mess-home':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['mess']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <MessHome
            onOpenDemand={() => navigate('mess-demand')}
            onOpenDishes={() => navigate('mess-dishes')}
            onOpenResults={() => navigate('mess-results')}
            onOpenPublishMenu={() => navigate('mess-publish')}
            onOpenComplaints={() => navigate('mess-complaints')}
            onOpenComplaintDetails={openMessComplaintDetails}
            onOpenFeedback={() => navigate('mess-feedback')}
            onOpenProfile={() => navigate('profile')}
            onOpenBoard={() => navigate('complaint-board')}
            onSignOut={() => navigate('login', true)}
          />
        </ProtectedRoute>
      );
      break;
    case 'mess-demand':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['mess']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <MessDemand onBackToHome={() => navigate('mess-home')} />
        </ProtectedRoute>
      );
      break;
    case 'mess-dishes':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['mess']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <MessDishes
            onBackToHome={() => navigate('mess-home')}
            onOpenProfile={() => navigate('profile')}
          />
        </ProtectedRoute>
      );
      break;
    case 'mess-results':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['mess']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <MessResults
            onBackToHome={() => navigate('mess-home')}
            onOpenDishes={() => navigate('mess-dishes')}
            onOpenPublishMenu={() => navigate('mess-publish')}
          />
        </ProtectedRoute>
      );
      break;
    case 'mess-publish':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['mess']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <MessPublishMenu
            onBackToHome={() => navigate('mess-home')}
            onOpenResults={() => navigate('mess-results')}
            onOpenDishes={() => navigate('mess-dishes')}
          />
        </ProtectedRoute>
      );
      break;
    case 'mess-complaints':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['mess']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <MessComplaints
            onOpenDetails={openMessComplaintDetails}
            onOpenBoard={() => navigate('complaint-board')}
            onBackToHome={() => navigate('mess-home')}
          />
        </ProtectedRoute>
      );
      break;
    case 'mess-complaint-details':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['mess']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <MessComplaintDetails
            complaintId={selectedComplaintId}
            onBack={() => navigate('mess-complaints')}
            onOpenBoard={() => navigate('complaint-board')}
          />
        </ProtectedRoute>
      );
      break;
    case 'mess-feedback':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['mess']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <MessFeedback
            onBackToHome={() => navigate('mess-home')}
            onOpenPublishMenu={() => navigate('mess-publish')}
          />
        </ProtectedRoute>
      );
      break;
    case 'coordinator-home':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['coordinator']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <CoordinatorDashboard
            onOpenLiveBus={() => navigate('live-bus')}
            onOpenComplaints={() => navigate('coordinator-complaints')}
            onOpenComplaintDetails={openCoordinatorComplaintDetails}
            onOpenFeedback={() => navigate('coordinator-feedback')}
            onOpenProfile={() => navigate('profile')}
            onOpenBoard={() => navigate('complaint-board')}
            onSignOut={() => navigate('login', true)}
          />
        </ProtectedRoute>
      );
      break;
    case 'coordinator-complaints':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['coordinator']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <CoordinatorComplaints
            onOpenDetails={openCoordinatorComplaintDetails}
            onBackToDashboard={() => navigate('coordinator-home')}
            onOpenBoard={() => navigate('complaint-board')}
          />
        </ProtectedRoute>
      );
      break;
    case 'coordinator-complaint-details':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['coordinator']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <CoordinatorComplaintDetails
            complaintId={selectedComplaintId}
            onBack={() => navigate('coordinator-complaints')}
            onOpenBoard={() => navigate('complaint-board')}
          />
        </ProtectedRoute>
      );
      break;
    case 'coordinator-feedback':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['coordinator']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <CoordinatorFeedback
            onBackToDashboard={() => navigate('coordinator-home')}
            onOpenComplaints={() => navigate('coordinator-complaints')}
          />
        </ProtectedRoute>
      );
      break;
    case 'warden-home':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['warden']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <WardenDashboard
            onOpenLiveBus={() => navigate('live-bus')}
            onOpenMessMenu={() => navigate('mess-menu')}
            onOpenComplaints={() => navigate('warden-complaints')}
            onOpenComplaintDetails={openWardenComplaintDetails}
            onOpenFeedback={() => navigate('warden-feedback')}
            onOpenProfile={() => navigate('profile')}
            onOpenBoard={() => navigate('complaint-board')}
            onSignOut={() => navigate('login', true)}
          />
        </ProtectedRoute>
      );
      break;
    case 'warden-complaints':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['warden']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <WardenComplaints
            onOpenDetails={openWardenComplaintDetails}
            onOpenBoard={() => navigate('complaint-board')}
            onBackToDashboard={() => navigate('warden-home')}
          />
        </ProtectedRoute>
      );
      break;
    case 'warden-complaint-details':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['warden']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <WardenComplaintDetails
            complaintId={selectedComplaintId}
            onBack={() => navigate('warden-complaints')}
            onOpenBoard={() => navigate('complaint-board')}
          />
        </ProtectedRoute>
      );
      break;
    case 'warden-feedback':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['warden']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <WardenFeedback
            onBackToDashboard={() => navigate('warden-home')}
            onOpenComplaints={() => navigate('warden-complaints')}
          />
        </ProtectedRoute>
      );
      break;
    case 'admin-home':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['admin']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <AdminDashboard
            onManageUsers={() => navigate('admin-users')}
            onManageBusRoutes={() => navigate('admin-buses')}
            onOpenProfile={() => navigate('profile')}
            onOpenBoard={() => navigate('complaint-board')}
            onSignOut={() => navigate('login', true)}
          />
        </ProtectedRoute>
      );
      break;
    case 'admin-users':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['admin']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <AdminUsers onBackToDashboard={() => navigate('admin-home')} />
        </ProtectedRoute>
      );
      break;
    case 'admin-buses':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['admin']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <AdminBusRoutes
            onBackToDashboard={() => navigate('admin-home')}
            onManageUsers={() => navigate('admin-users')}
          />
        </ProtectedRoute>
      );
      break;
    case 'live-bus':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['student', 'coordinator', 'warden']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <div className="space-y-5">
            {renderBackButton()}
            <LiveBus />
          </div>
        </ProtectedRoute>
      );
      break;
    case 'mess-menu':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['student', 'warden']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <div className="space-y-5">
            {renderBackButton()}
            <MessMenu
              onNavigate={
                user?.role === 'student'
                  ? (destination) => navigate(destination)
                  : undefined
              }
            />
          </div>
        </ProtectedRoute>
      );
      break;
    case 'voting':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['student']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <div className="space-y-5">
            {renderBackButton()}
            <Voting />
          </div>
        </ProtectedRoute>
      );
      break;
    case 'feedback':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['student']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <div className="space-y-5">
            {renderBackButton()}
            <StudentFeedback />
          </div>
        </ProtectedRoute>
      );
      break;
    case 'raise-complaint':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['student']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <div className="space-y-5">
            {renderBackButton()}
            <RaiseComplaint
              onTrackCode={(code) => {
                setTrackedCode(code);
                navigate('track-complaint');
              }}
            />
          </div>
        </ProtectedRoute>
      );
      break;
    case 'track-complaint':
      pageContent = (
        <ProtectedRoute
          allowedRoles={['student']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <div className="space-y-5">
            {renderBackButton()}
            <TrackComplaint
              initialCode={trackedCode}
              onRaiseComplaint={() => navigate('raise-complaint')}
            />
          </div>
        </ProtectedRoute>
      );
      break;
    case 'not-found':
      pageContent = (
        <NotFound
          onGoHome={() =>
            user ? navigateRoleHome(user.role) : navigate('login')
          }
        />
      );
      break;
    case 'student-home':
    default:
      pageContent = (
        <ProtectedRoute
          allowedRoles={['student']}
          onUnauthenticated={handleUnauthenticated}
          onGoToRoleHome={handleGoToRoleHome}
        >
          <StudentHome onNavigate={handleStudentNavigate} />
        </ProtectedRoute>
      );
      break;
  }

  return (
    <Layout
      activeTarget={getActiveNavTarget(view)}
      isSignedIn={Boolean(user)}
      userRole={user?.role}
      onNavigate={handleNavTarget}
      onSignOut={() => void handleSignOut()}
    >
      {pageContent}
    </Layout>
  );
}
