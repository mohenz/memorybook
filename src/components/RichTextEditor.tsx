import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import {
  Bold,
  CheckSquare,
  Code,
  Heading1,
  Heading2,
  Italic,
  List,
  ListOrdered,
  LucideIcon,
  Minus,
  Quote,
  Redo2,
  Strikethrough,
  Underline,
  Undo2,
} from 'lucide-react';
import { noteContentToHtml } from '../utils/markdown';

interface RichTextEditorProps {
  // Initial content only (HTML or legacy markdown); remount with a new `key` to load another note.
  initialContent: string;
  onChange: (html: string) => void;
  placeholder: string;
  className?: string;
}

type ToolbarButton = {
  key: string;
  icon: LucideIcon;
  label: string;
  run: (editor: Editor) => void;
  isActive?: (editor: Editor) => boolean;
  canRun?: (editor: Editor) => boolean;
};

const BUTTONS: (ToolbarButton | 'divider')[] = [
  { key: 'undo', icon: Undo2, label: '실행 취소', run: (e) => e.chain().focus().undo().run(), canRun: (e) => e.can().undo() },
  { key: 'redo', icon: Redo2, label: '다시 실행', run: (e) => e.chain().focus().redo().run(), canRun: (e) => e.can().redo() },
  'divider',
  { key: 'h1', icon: Heading1, label: '제목 1', run: (e) => e.chain().focus().toggleHeading({ level: 1 }).run(), isActive: (e) => e.isActive('heading', { level: 1 }) },
  { key: 'h2', icon: Heading2, label: '제목 2', run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run(), isActive: (e) => e.isActive('heading', { level: 2 }) },
  'divider',
  { key: 'bold', icon: Bold, label: '굵게', run: (e) => e.chain().focus().toggleBold().run(), isActive: (e) => e.isActive('bold') },
  { key: 'italic', icon: Italic, label: '기울임', run: (e) => e.chain().focus().toggleItalic().run(), isActive: (e) => e.isActive('italic') },
  { key: 'underline', icon: Underline, label: '밑줄', run: (e) => e.chain().focus().toggleUnderline().run(), isActive: (e) => e.isActive('underline') },
  { key: 'strike', icon: Strikethrough, label: '취소선', run: (e) => e.chain().focus().toggleStrike().run(), isActive: (e) => e.isActive('strike') },
  'divider',
  { key: 'bullet', icon: List, label: '글머리 목록', run: (e) => e.chain().focus().toggleBulletList().run(), isActive: (e) => e.isActive('bulletList') },
  { key: 'ordered', icon: ListOrdered, label: '번호 목록', run: (e) => e.chain().focus().toggleOrderedList().run(), isActive: (e) => e.isActive('orderedList') },
  { key: 'task', icon: CheckSquare, label: '체크박스', run: (e) => e.chain().focus().toggleTaskList().run(), isActive: (e) => e.isActive('taskList') },
  'divider',
  { key: 'quote', icon: Quote, label: '인용', run: (e) => e.chain().focus().toggleBlockquote().run(), isActive: (e) => e.isActive('blockquote') },
  { key: 'code', icon: Code, label: '코드 블록', run: (e) => e.chain().focus().toggleCodeBlock().run(), isActive: (e) => e.isActive('codeBlock') },
  { key: 'hr', icon: Minus, label: '구분선', run: (e) => e.chain().focus().setHorizontalRule().run() },
];

const TOOLBAR_BUTTONS = BUTTONS.filter((b): b is ToolbarButton => b !== 'divider');

function Toolbar({ editor }: { editor: Editor | null }) {
  // Re-render only when button states change, not on every keystroke.
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      Object.fromEntries(
        TOOLBAR_BUTTONS.map((b) => [
          b.key,
          { active: !!e && !!b.isActive?.(e), disabled: !e || (b.canRun ? !b.canRun(e) : false) },
        ]),
      ),
  });

  return (
    <div className="flex flex-wrap items-center gap-1 border-b border-grid-line pb-2" role="toolbar" aria-label="서식 도구">
      {BUTTONS.map((button, index) => {
        if (button === 'divider') return <span key={`divider-${index}`} className="mx-1 h-5 w-px bg-grid-line" aria-hidden="true" />;
        const { key, icon: Icon, label, run } = button;
        const active = state?.[key]?.active ?? false;
        return (
          <button
            key={key}
            type="button"
            onClick={() => editor && run(editor)}
            disabled={state?.[key]?.disabled ?? true}
            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:opacity-40 ${
              active ? 'bg-primary/15 text-primary' : 'text-on-surface-variant hover:bg-surface-container hover:text-primary'
            }`}
            title={label}
            aria-label={label}
            aria-pressed={button.isActive ? active : undefined}
          >
            <Icon className="h-4 w-4" />
          </button>
        );
      })}
    </div>
  );
}

export default function RichTextEditor({ initialContent, onChange, placeholder, className = '' }: RichTextEditorProps) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: { openOnClick: false } }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder }),
    ],
    content: noteContentToHtml(initialContent),
    // Avoids a hydration mismatch and lets react-dom/server tests render the shell.
    immediatelyRender: false,
    editorProps: {
      attributes: { class: `rich-text-editor prose prose-slate max-w-none focus:outline-none ${className}`, 'aria-label': '메모 내용' },
    },
    // An emptied document still serializes as "<p></p>"; store '' so empty-note checks keep working.
    onUpdate: ({ editor: e }) => onChange(e.isEmpty ? '' : e.getHTML()),
  });

  return (
    <>
      <Toolbar editor={editor} />
      <EditorContent editor={editor} className="flex min-h-0 flex-1 flex-col [&>.ProseMirror]:flex-1" />
    </>
  );
}
