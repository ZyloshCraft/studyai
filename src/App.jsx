import { useRouter } from './lib/router.jsx';
import { AppShell } from './components/AppShell.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';
import { SubjectPage } from './pages/SubjectPage.jsx';
import { ChapterPage } from './pages/ChapterPage.jsx';
import { ResourcePage } from './pages/ResourcePage.jsx';
import { SettingsPage } from './pages/SettingsPage.jsx';
import { SearchPage } from './pages/SearchPage.jsx';
import { ReviewPage } from './pages/ReviewPage.jsx';
import { StatsPage } from './pages/StatsPage.jsx';
import { NotFoundPage } from './pages/NotFoundPage.jsx';

export default function App() {
  const { route } = useRouter();

  let page;
  switch (route.name) {
    case 'dashboard':
      page = <DashboardPage />;
      break;
    case 'subject':
      page = <SubjectPage key={`subject-${route.id}`} />;
      break;
    case 'chapter':
      page = <ChapterPage key={`chapter-${route.id}`} />;
      break;
    case 'resource':
      page = <ResourcePage key={`resource-${route.id}`} />;
      break;
    case 'settings':
      page = <SettingsPage />;
      break;
    case 'search':
      page = <SearchPage />;
      break;
    case 'review':
      page = <ReviewPage />;
      break;
    case 'stats':
      page = <StatsPage />;
      break;
    default:
      page = <NotFoundPage />;
  }

  return <AppShell>{page}</AppShell>;
}
