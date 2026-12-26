'use client';

import { useState, type ReactNode } from 'react';
import { FileText, Presentation, X } from 'lucide-react';
import {
  DndContext, closestCenter, DragOverlay,
  MouseSensor, TouchSensor, KeyboardSensor,
  useSensor, useSensors,
  type DragStartEvent, type DragEndEvent, type DraggableAttributes,
} from '@dnd-kit/core';
import {
  SortableContext, sortableKeyboardCoordinates,
  horizontalListSortingStrategy, arrayMove, useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { PDFDocument } from '@/types';

/**
 * Horizontal multi-document tabs row, rendered between the workspace
 * header (56px) and the main content area. Matches the reference
 * design: each tab is a small file-icon + filename pill, the active
 * tab gets a soft `--bg-panel` background and a 2px violet
 * underline. Hover reveals a close × on each tab.
 *
 * Drag-reorder is supported via @dnd-kit (horizontal axis) — the
 * machinery was previously inside SidebarThumbnails's vertical
 * document list, which has been retired in favour of this row.
 *
 * Returns null when no documents are open (so the workspace doesn't
 * show an empty strip on first load).
 */

interface Props {
  documents:        PDFDocument[];
  activeDocumentId: string | null;
  onSelect:         (id: string) => void;
  onRemove:         (id: string) => void;
  onReorder?:       (ids: string[]) => void;
  /**
   * Optional right-side slot — sticky, sits to the right of the scrollable
   * tab strip with a vertical divider between them. Used by the workspace
   * page to host the per-document tool icons (split/panel/pomodoro/…)
   * that used to clutter the top header.
   */
  rightSlot?:       ReactNode;
  /**
   * Phones: the tabs get a row of their own and the tools go in a second row.
   * In one row the tools (about 420 px) left no room for a single tab on a
   * 390 px screen, and the last tool was off the screen.
   */
  stacked?:         boolean;
}

/**
 * Height of the bar on a phone, where it is two rows: tabs 40, tools 45 with
 * the line above them, and the line under the bar. The workspace opens its
 * side panels under it, so the button that closes the tools stays in reach.
 */
export const DOC_TABS_STACKED_HEIGHT = 86;

export default function DocTabsBar({
  documents, activeDocumentId, onSelect, onRemove, onReorder, rightSlot, stacked = false,
}: Props) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor,    { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor,    { activationConstraint: { delay: 200, tolerance: 5 } }),
    // Space picks a tab up and drops it; Enter is left alone so that it opens
    // the tab (by default Enter also starts a drag, and a keyboard could then
    // never switch documents).
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter', 'Tab'] },
    }),
  );

  const handleDragStart = (event: DragStartEvent) => {
    setDraggingId(event.active.id as string);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setDraggingId(null);
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = documents.findIndex((d) => d.id === active.id);
    const newIndex = documents.findIndex((d) => d.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    onReorder?.(arrayMove(documents.map((d) => d.id), oldIndex, newIndex));
  };

  const draggingDoc = draggingId ? documents.find((d) => d.id === draggingId) : null;

  if (documents.length === 0) return null;

  return (
    <div
      style={{
        display: 'flex', alignItems: 'stretch',
        flexDirection: stacked ? 'column' : 'row',
        // 44px (vs. tabs' own 40px) gives the 42px-tall HdrBtn icons in
        // the optional right slot 1px of breathing room top + bottom. Tabs
        // still anchor flex-end so the active-tab underline lines up with
        // the borderBottom.
        height: stacked ? DOC_TABS_STACKED_HEIGHT : 44, flexShrink: 0,
        borderBottom: '1px solid var(--border-subtle)',
        background: 'var(--bg-app)',
      }}
    >
      {/* Scrollable tab strip — takes all available width */}
      <div
        role="tablist"
        aria-label="Open documents"
        style={{
          flex: stacked ? 'none' : 1, minWidth: 0,
          height: stacked ? 40 : undefined,
          display: 'flex', alignItems: 'flex-end', gap: 2,
          padding: stacked ? '0 8px' : '0 16px',
          overflowX: 'auto', overflowY: 'hidden',
        }}
      >
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={documents.map((d) => d.id)}
            strategy={horizontalListSortingStrategy}
          >
            {documents.map((doc) => (
              <SortableTab
                key={doc.id}
                doc={doc}
                isActive={doc.id === activeDocumentId}
                onSelect={onSelect}
                onRemove={onRemove}
              />
            ))}
          </SortableContext>
          <DragOverlay dropAnimation={{ duration: 150, easing: 'ease' }}>
            {draggingDoc && (
              <div style={{ opacity: 0.92 }}>
                <TabVisual doc={draggingDoc} isActive={draggingDoc.id === activeDocumentId} />
              </div>
            )}
          </DragOverlay>
        </DndContext>
      </div>

      {/* Optional right-side slot — sticky, sits outside the scroll
          container so popovers (export menu, settings dropdown) can
          escape the row downward without being clipped. */}
      {rightSlot && (
        <div
          className={stacked ? 'doc-tools-stacked' : undefined}
          style={stacked ? {
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            gap: 2, padding: '0 8px', flex: 1,
            borderTop: '1px solid var(--border-subtle)',
            minWidth: 0,
          } : {
            display: 'flex', alignItems: 'center',
            gap: 2, padding: '0 10px',
            borderLeft: '1px solid var(--border-subtle)',
            flexShrink: 0,
          }}
        >
          {rightSlot}
        </div>
      )}
    </div>
  );
}

// ── Sortable tab ──────────────────────────────────────────────────────────────

function SortableTab({
  doc, isActive, onSelect, onRemove,
}: {
  doc: PDFDocument; isActive: boolean;
  onSelect: (id: string) => void; onRemove: (id: string) => void;
}) {
  const {
    attributes, listeners, setNodeRef, setActivatorNodeRef,
    transform, transition, isDragging,
  } = useSortable({ id: doc.id });

  // The pointer can drag the tab from anywhere on it (the listeners sit on the
  // wrapper). The keyboard works on the tab button inside: it is the element
  // that takes focus, and the only one from which Space starts a drag.
  return (
    <div
      ref={setNodeRef}
      role="presentation"
      style={{
        transform: CSS.Transform.toString(transform),
        transition: transition ?? undefined,
        opacity: isDragging ? 0 : 1,
        display: 'flex', alignItems: 'stretch',
      }}
      {...listeners}
    >
      <TabVisual
        doc={doc}
        isActive={isActive}
        onClick={() => onSelect(doc.id)}
        onClose={() => onRemove(doc.id)}
        tabRef={setActivatorNodeRef}
        tabAttributes={attributes}
      />
    </div>
  );
}

// ── Visual (also reused for the drag overlay) ─────────────────────────────────

function TabVisual({
  doc, isActive, onClick, onClose, tabRef, tabAttributes,
}: {
  doc: PDFDocument;
  isActive: boolean;
  onClick?: () => void;
  onClose?: () => void;
  tabRef?: (element: HTMLElement | null) => void;
  tabAttributes?: DraggableAttributes;
}) {
  const Icon = doc.type === 'pptx' ? Presentation : FileText;
  return (
    <div
      role="presentation"
      className="group"
      onClick={onClick}
      style={{
        position: 'relative',
        display: 'flex', alignItems: 'center', gap: 8,
        height: 40,
        padding: '0 12px',
        cursor: 'pointer',
        userSelect: 'none',
        background: isActive ? 'var(--bg-panel)' : 'transparent',
        borderRadius: '8px 8px 0 0',
        transition: 'background 0.12s',
        minWidth: 0, maxWidth: 220, flexShrink: 0,
      }}
      onMouseOver={(e) => {
        if (!isActive) (e.currentTarget as HTMLElement).style.background = 'var(--bg-hover)';
      }}
      onMouseOut={(e) => {
        if (!isActive) (e.currentTarget as HTMLElement).style.background = 'transparent';
      }}
    >
      {/* The tab itself: a real button, so Tab reaches it and Enter opens the
          document. Its click reaches the handler on the row above. */}
      <button
        type="button"
        ref={tabRef}
        {...tabAttributes}
        role="tab"
        aria-selected={isActive}
        aria-pressed={undefined}
        tabIndex={onClick ? 0 : -1}
        title={doc.name}
        className="doc-tab-button"
        style={{
          display: 'flex', alignItems: 'center', gap: 8,
          flex: 1, minWidth: 0, height: '100%',
          // A little room around the text for the focus ring, taken back by
          // the margin so the tab keeps its size.
          padding: '0 4px', margin: '0 -4px', background: 'none', border: 'none',
          font: 'inherit', color: 'inherit', cursor: 'pointer', textAlign: 'start',
        }}
      >
        <Icon
          size={13}
          aria-hidden
          style={{
            color: isActive ? 'var(--accent)' : 'var(--text-3)',
            flexShrink: 0,
          }}
        />
        <span style={{
          fontSize: 12.5,
          fontWeight: isActive ? 600 : 500,
          color: isActive ? 'var(--text-1)' : 'var(--text-2)',
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          flex: 1, minWidth: 0,
        }}>
          {doc.name}
        </span>
      </button>
      {onClose && (
        <button
          onClick={(e) => { e.stopPropagation(); onClose(); }}
          onPointerDown={(e) => e.stopPropagation()}
          aria-label={`Close ${doc.name}`}
          className="opacity-0 group-hover:opacity-100 tap-target"
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            width: 18, height: 18, borderRadius: 4,
            background: 'transparent', border: 'none', cursor: 'pointer',
            color: 'var(--text-3)', flexShrink: 0,
            transition: 'opacity 0.12s, color 0.12s, background 0.12s',
          }}
          onMouseOver={(e) => Object.assign(e.currentTarget.style, { color: 'var(--red)', background: 'var(--bg-hover)' })}
          onMouseOut={(e)  => Object.assign(e.currentTarget.style, { color: 'var(--text-3)', background: 'transparent' })}
        >
          <X size={11} />
        </button>
      )}
      {/* Active underline */}
      {isActive && (
        <span
          aria-hidden
          style={{
            position: 'absolute',
            left: 8, right: 8, bottom: -1,
            height: 2, borderRadius: 1,
            background: 'var(--accent)',
          }}
        />
      )}
    </div>
  );
}
