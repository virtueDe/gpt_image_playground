import { useEffect, useId, useRef, useState } from 'react'
import { STUDIO_VIDEO_REFERENCE_TYPES, type StudioVideoReferenceKind } from '../lib/studioVideoReferences'

export function VideoPromptInput({ value, onChange, mentions, className }: {
  value: string
  onChange: (value: string) => void
  mentions: { label: string; name: string }[]
  className: string
}) {
  const input = useRef<HTMLTextAreaElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const listId = useId()
  const [mention, setMention] = useState<{ start: number; end: number; query: string }>()
  const [highlight, setHighlight] = useState(0)
  const choices = mention ? mentions.filter((item) => item.label.includes(mention.query) || item.name.toLowerCase().includes(mention.query.toLowerCase())) : []
  const selected = Math.min(highlight, choices.length - 1)

  useEffect(() => {
    if (selected >= 0) list.current?.children[selected]?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const updateMention = (el: HTMLTextAreaElement) => {
    const cursor = el.selectionStart
    const match = el.selectionEnd === cursor ? /[@＠]([^\s@＠，。！？、；：（）]*)$/.exec(el.value.slice(0, cursor)) : null
    if (!match || mentions.some((item) => item.label === `@${match[1]}`)) {
      setMention(undefined)
      return
    }
    setMention({ start: match.index, end: cursor, query: match[1] })
    setHighlight(0)
  }

  const insertMention = (label: string) => {
    const el = input.current
    if (!el || !mention) return
    const token = `${label} `
    el.setRangeText(token, mention.start, mention.end, 'end')
    onChange(el.value)
    setMention(undefined)
    el.focus()
  }

  return (
    <div className="relative">
      <textarea ref={input} aria-label="视频提示词" placeholder={mentions.length ? '描述主体、动作和镜头，输入 @ 引用素材…' : '描述主体、动作和镜头…'}
        rows={1} required value={value} className={className} aria-autocomplete="list"
        aria-controls={choices.length ? listId : undefined} aria-activedescendant={selected >= 0 ? `${listId}-${selected}` : undefined}
        onChange={(event) => {
          onChange(event.target.value)
          if (!(event.nativeEvent as InputEvent).isComposing) updateMention(event.currentTarget)
        }}
        onCompositionStart={() => setMention(undefined)}
        onCompositionEnd={(event) => updateMention(event.currentTarget)}
        onClick={(event) => updateMention(event.currentTarget)} onBlur={() => setMention(undefined)}
        onKeyUp={(event) => {
          if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) updateMention(event.currentTarget)
        }}
        onKeyDown={(event) => {
          if (!choices.length || event.nativeEvent.isComposing) return
          if (event.key === 'Escape') {
            setMention(undefined)
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setHighlight((selected + (event.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length)
          } else if (event.key === 'Enter' || event.key === 'Tab') {
            event.preventDefault()
            insertMention(choices[selected].label)
          }
        }} />
      {choices.length > 0 && <div ref={list} id={listId} role="listbox" aria-label="引用素材" className="absolute bottom-full left-0 z-10 mb-1.5 max-h-48 w-full max-w-sm overflow-y-auto rounded-xl border border-gray-200 bg-white p-1 shadow-lg dark:border-white/[0.12] dark:bg-gray-900">
        {choices.map((item, index) => (
          <button key={item.label} id={`${listId}-${index}`} type="button" tabIndex={-1} role="option" aria-selected={index === selected}
            onPointerDown={(event) => event.preventDefault()} onClick={() => insertMention(item.label)}
            className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm ${index === selected ? 'bg-blue-50 dark:bg-blue-500/20' : 'hover:bg-gray-50 dark:hover:bg-white/[0.06]'}`}>
            <span className="shrink-0 font-medium">{item.label}</span><span className="truncate text-xs text-gray-500">{item.name}</span>
          </button>
        ))}
      </div>}
    </div>
  )
}

export function VideoLinkInput({ label, onAdd }: { label: string; onAdd: (url: string) => void }) {
  const [link, setLink] = useState('')
  return <div className="flex min-w-0 flex-1 items-center gap-2">
    <input aria-label={label} type="text" inputMode="url" value={link} placeholder="https://…"
      onChange={(event) => setLink(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          onAdd(link.trim())
        }
      }}
      className="w-0 flex-1 rounded-lg border border-gray-200 bg-white px-2 py-1 dark:border-white/[0.14] dark:bg-gray-900" />
    <button type="button" onClick={() => onAdd(link.trim())} className="shrink-0 rounded-lg px-1 py-1 text-blue-600 dark:text-blue-400">添加</button>
  </div>
}

export function VideoReferenceUpload({ items, hint, kinds, accept, onAdd, onAddLink, onRemove }: {
  items: { label: string; name: string }[]
  hint: string
  kinds: StudioVideoReferenceKind[]
  accept?: string
  onAdd: (files: File[]) => void
  onAddLink: (kind: StudioVideoReferenceKind, link: string) => boolean
  onRemove: (index: number) => void
}) {
  const hintId = useId()
  const linkId = useId()
  const [linkOpen, setLinkOpen] = useState(false)
  const [kindChoice, setLinkKind] = useState<StudioVideoReferenceKind>('image')
  const linkKind = kinds.includes(kindChoice) ? kindChoice : kinds[0]
  return (
    <div className="min-w-0 rounded-lg border border-dashed border-gray-300 px-2 py-1 dark:border-white/[0.14]">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
        <span className="font-medium">参考素材{items.length > 0 && <span className="ml-1.5 font-normal text-gray-500">{items.length} 个</span>}</span>
        <div className="flex items-center gap-2 font-medium text-blue-600 dark:text-blue-400">
          <label className="cursor-pointer rounded focus-within:outline focus-within:outline-2 focus-within:outline-blue-500">
            上传文件
            <input type="file" aria-label="上传参考素材" aria-describedby={hintId} className="sr-only" accept={accept ?? kinds.map((kind) => STUDIO_VIDEO_REFERENCE_TYPES[kind].accept).join(',')} multiple
              onChange={(event) => {
                onAdd(Array.from(event.currentTarget.files ?? []))
                event.currentTarget.value = ''
              }} />
          </label>
          <button type="button" aria-expanded={linkOpen} aria-controls={linkOpen ? linkId : undefined} onClick={() => setLinkOpen(!linkOpen)}>添加链接</button>
        </div>
      </div>
      <p id={hintId} className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{hint}</p>
      {linkOpen && <div id={linkId} className="mt-1 flex items-center gap-2 text-sm">
        {kinds.length > 1 && <select aria-label="链接素材类型" value={linkKind}
          onChange={(event) => setLinkKind(event.currentTarget.value as StudioVideoReferenceKind)}
          className="rounded-lg border border-gray-200 bg-white px-2 py-1 dark:border-white/[0.14] dark:bg-gray-900">
          {kinds.map((kind) => <option key={kind} value={kind}>{STUDIO_VIDEO_REFERENCE_TYPES[kind].label}</option>)}
        </select>}
        <VideoLinkInput label="参考素材链接" onAdd={(link) => { if (onAddLink(linkKind, link)) setLinkOpen(false) }} />
      </div>}
      {items.length > 0 && <ul className="mt-1 max-h-24 space-y-0.5 overflow-y-auto">
        {items.map(({ name, label }, index) => (
          <li key={`${index}:${name}`} className="flex items-center gap-2 text-xs">
            <span className="shrink-0 font-medium">{label.slice(1)}</span>
            <span className="min-w-0 flex-1 truncate text-gray-500 dark:text-gray-400">{name}</span>
            <button type="button" aria-label={`移除${label.slice(1)}`} onClick={() => onRemove(index)} className="shrink-0 text-gray-500 hover:text-red-500">移除</button>
          </li>
        ))}
      </ul>}
    </div>
  )
}
