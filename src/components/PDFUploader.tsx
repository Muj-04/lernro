'use client';
import { useCallback, useRef, useState } from 'react';
import { Upload, FileText } from 'lucide-react';
import { validatePdfOrPptx } from '@/lib/fileValidation';

// Hidden from the eye, not from the keyboard or a screen reader: an input with
// "display: none" cannot be focused, so the file dialog could only be opened
// with a pointer.
const VISUALLY_HIDDEN: React.CSSProperties = {
  position: 'absolute', width: 1, height: 1, padding: 0, margin: -1,
  overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap', border: 0, opacity: 0,
};

interface Props {
  onFilesAdded: (files: File[]) => void;
  compact?: boolean;
  /** Told why a chosen file was refused. The compact button has no room to say it itself. */
  onRejected?: (message: string) => void;
}

const shortName = (name: string) => (name.length > 40 ? `${name.slice(0, 37)}…` : name);

export default function PDFUploader({ onFilesAdded, compact = false, onRejected }: Props) {
  const [isDragging, setIsDragging] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [inputFocused, setInputFocused] = useState(false);
  const dragCounter = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFiles = useCallback(
    async (files: FileList | null) => {
      if (!files) return;
      setUploadError(null);
      const results = await Promise.all(
        Array.from(files).map(async (f) => {
          const r = await validatePdfOrPptx(f);
          return { file: f, result: r };
        }),
      );
      const rejected = results.filter((r) => !r.result.valid);
      const accepted  = results.filter((r) => r.result.valid).map((r) => r.file);
      if (rejected.length > 0) {
        const reason = rejected[0].result.error ?? 'Invalid file.';
        const message = rejected.length === 1
          ? `"${shortName(rejected[0].file.name)}" was not added. ${reason}`
          : `${rejected.length} files were not added. ${reason}`;
        setUploadError(message);
        onRejected?.(message);
      }
      if (accepted.length > 0) onFilesAdded(accepted);
    },
    [onFilesAdded, onRejected],
  );

  const onDragEnter = (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); dragCounter.current += 1; setIsDragging(true); };
  const onDragOver  = (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); };
  const onDragLeave = (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); dragCounter.current -= 1; if (dragCounter.current === 0) setIsDragging(false); };
  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation();
    dragCounter.current = 0; setIsDragging(false);
    void handleFiles(e.dataTransfer.files);
  }, [handleFiles]);

  if (compact) {
    return (
      <label
        style={{
          position: 'relative',
          outline: inputFocused ? '2px solid var(--accent)' : 'none', outlineOffset: 2,
          display: 'inline-flex', alignItems: 'center', gap: 6,
          padding: '5px 10px',
          borderRadius: 4,
          background: 'var(--bg-elevated)',
          border: '1px solid var(--border)',
          color: 'var(--text-2)',
          fontSize: 12, fontWeight: 500,
          cursor: 'pointer',
          fontFamily: 'inherit',
          transition: 'background 0.15s, color 0.15s, border-color 0.15s, transform 0.15s',
          userSelect: 'none',
        }}
        onMouseOver={(e) => Object.assign(e.currentTarget.style, {
          background: 'var(--bg-active)',
          color: 'var(--text-1)',
          borderColor: 'var(--border-strong)',
          transform: 'scale(1.03)',
        })}
        onMouseOut={(e) => Object.assign(e.currentTarget.style, {
          background: 'var(--bg-elevated)',
          color: 'var(--text-2)',
          borderColor: 'var(--border)',
          transform: 'scale(1)',
        })}
      >
        <Upload size={12} aria-hidden />
        {/* On a phone only the icon shows (see .doc-tools-stacked); the input keeps the name. */}
        <span className="add-file-text">Add file</span>
        <input
          type="file"
          accept=".pdf,.pptx"
          aria-label="Add file"
          multiple style={VISUALLY_HIDDEN}
          onFocus={(e) => setInputFocused(e.target.matches(':focus-visible'))}
          onBlur={() => setInputFocused(false)}
          onChange={(e) => { void handleFiles(e.target.files); e.target.value = ''; }}
        />
      </label>
    );
  }

  return (
    <div
      className="animate-fade-in"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onClick={() => inputRef.current?.click()}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        inputRef.current?.click();
      }}
      aria-label="Add files: drop them here or press Enter to browse. PDF and PPTX, up to 50 MB."
      style={{
        display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center',
        gap: 16,
        padding: '40px 32px',
        borderRadius: 4,
        border: `1.5px dashed ${isDragging ? 'var(--accent)' : 'var(--border-strong)'}`,
        background: isDragging ? 'var(--accent-muted)' : 'var(--bg-elevated)',
        cursor: 'pointer',
        userSelect: 'none',
        transform: isDragging ? 'scale(1.02)' : 'scale(1)',
        transition: 'border-color 0.18s, background 0.18s, transform 0.18s cubic-bezier(0.34,1.56,0.64,1)',
      }}
    >
      <div style={{
        width: 44, height: 44,
        background: isDragging ? 'var(--accent-muted)' : 'var(--bg-active)',
        border: `1px solid ${isDragging ? 'rgba(89,101,217,.3)' : 'var(--border)'}`,
        borderRadius: 4,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        transform: isDragging ? 'scale(1.12)' : 'scale(1)',
        transition: 'background 0.18s, border-color 0.18s, transform 0.22s cubic-bezier(0.34,1.56,0.64,1)',
      }}>
        <FileText size={20} style={{ color: isDragging ? 'var(--accent-hover)' : 'var(--text-2)', transition: 'color 0.18s' }} />
      </div>

      <div style={{ textAlign: 'center' }}>
        <p style={{ fontSize: 14, fontWeight: 500, color: 'var(--text-1)', marginBottom: 4 }}>
          Drop files here or{' '}
          <span style={{ color: 'var(--accent-hover)', textDecoration: 'underline', textUnderlineOffset: 3 }}>
            browse
          </span>
        </p>
        <p style={{ fontSize: 12, color: 'var(--text-3)' }}>PDF and PPTX • max 50 MB</p>
      </div>

      {uploadError && (
        <p role="alert" style={{ fontSize: 12, color: 'var(--red, #ef4444)', margin: 0, textAlign: 'center' }}>
          {uploadError}
        </p>
      )}

      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.pptx"
        multiple style={{ display: 'none' }}
        tabIndex={-1}
        aria-hidden
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => { void handleFiles(e.target.files); e.target.value = ''; }}
      />
    </div>
  );
}
