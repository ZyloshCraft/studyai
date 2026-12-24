import { ConfirmDialog } from './ConfirmDialog.jsx';
import { SubjectModal } from './SubjectModal.jsx';
import { ChapterModal } from './ChapterModal.jsx';
import { ResourceEditModal } from './ResourceEditModal.jsx';
import { ImportModal } from './ImportModal.jsx';
import { useUi } from '../context/UiContext.jsx';

/** Héberge la modale active et la boîte de confirmation. */
export function OverlayHost() {
  const ui = useUi();
  const modal = ui.modal;

  let modalNode = null;
  if (modal?.type === 'subject') {
    modalNode = (
      <SubjectModal
        key={`subject-${modal.mode}-${modal.subject?.id ?? 'new'}`}
        mode={modal.mode}
        subject={modal.subject ?? null}
      />
    );
  } else if (modal?.type === 'chapter') {
    modalNode = (
      <ChapterModal
        key={`chapter-${modal.mode}-${modal.chapter?.id ?? 'new'}-${modal.subjectId ?? ''}`}
        mode={modal.mode}
        subjectId={modal.subjectId ?? null}
        chapter={modal.chapter ?? null}
      />
    );
  } else if (modal?.type === 'resource-edit') {
    modalNode = <ResourceEditModal key={`resource-edit-${modal.resourceId}`} resourceId={modal.resourceId} />;
  } else if (modal?.type === 'import') {
    modalNode = <ImportModal key={`import-${modal.chapterId ?? 'any'}`} chapterId={modal.chapterId ?? null} />;
  }

  return (
    <>
      {modalNode}
      <ConfirmDialog />
    </>
  );
}
