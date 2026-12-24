import { useRouter } from './lib/router.jsx';
import { AppShell } from './components/AppShell.jsx';
import { DashboardPage } from './pages/DashboardPage.jsx';
import { SubjectPage } from './pages/SubjectPage.jsx';
import { ChapterPage } from './pages/ChapterPage.jsx';
import { ResourcePage } from './pages/ResourcePage.jsx';
import { SettingsPage } from './pages/SettingsPage.jsx';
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
    default:
      page = <NotFoundPage />;
  }

  return <AppShell>{page}</AppShell>;
}
