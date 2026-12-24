import { BookOpen, ClipboardList, FileCheck2, GraduationCap } from 'lucide-react';
import { resourceTypeMeta } from '../lib/constants.js';

const TYPE_ICONS = {
  course: BookOpen,
  exercises: ClipboardList,
  method_sheet: FileCheck2,
  exam: GraduationCap,
};

export function resourceTypeIcon(type) {
  return TYPE_ICONS[type] ?? FileCheck2;
}

export function ResourceTypeBadge({ type, short = false, className = '' }) {
  const meta = resourceTypeMeta(type);
  const Icon = resourceTypeIcon(type);
  return (
    <span className={`chip chip-accent ${className}`} title={`Type : ${meta.label}`}>
      <Icon size={11} aria-hidden="true" />
      {short ? meta.short : meta.label}
    </span>
  );
}
