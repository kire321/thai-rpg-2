// View.tsx - React components for Thai RPG PWA
import React, { useRef, useEffect, useState } from 'react';
import {
  Settings, RefreshCw, Download, Upload, X,
  Plus, Minus, Trash2, AlertTriangle,
  Eye, ChevronRight, ChevronDown, ChevronUp, FastForward, Volume2,
  Image, BookOpen, Home, Archive,
} from 'lucide-react';
import type { ViewProps } from '../types';
import { ContentBrowser } from './ContentBrowser';
import { ART_VERSION } from '../artVersion';
import { getOtaProgress } from '../ota/client';
import { speakThai } from '../model/tts';

// All content is bundled: pictures live under ./cms relative to the app.
const CMS_BASE = 'cms';

// ===================== CACHED IMAGE (SW cache, not blob URLs) =====================
//
// Images are cached by the Service Worker (CORS mode, non-opaque responses).
// We use the ORIGINAL URL — the SW intercepts the request and serves from cache
// when offline. Blob URLs are NOT used because they're in-memory only and get
// garbage-collected when the app is backgrounded on mobile.
//
// Diagnostic state tracks image health for debugging backgrounding issues.

// Global image diagnostics — exported for use by ImageCacheDiagnostics
export const imageDiagnostics: {
  lastHidden?: number;
  lastShown?: number;
  brokenImages: string[];
  retryCount: number;
  lastError?: string;
} = {
  brokenImages: [],
  retryCount: 0,
};

// Track visibility changes to diagnose image issues.
// When returning from background, mobile browsers may have discarded
// in-memory image data. We trigger a retry on all CachedImage components.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      imageDiagnostics.lastHidden = Date.now();
    } else {
      imageDiagnostics.lastShown = Date.now();
      // Dispatch a custom event that CachedImage components listen for.
      // This is more reliable than querying DOM img elements because
      // failed images render as div placeholders (not <img> tags).
      window.dispatchEvent(new CustomEvent('thai-rpg-retry-images'));
    }
  });

  // When the network comes back, retry any images that failed while offline.
  window.addEventListener('online', () => {
    window.dispatchEvent(new CustomEvent('thai-rpg-retry-images'));
  });
}

const CachedImage: React.FC<{ src: string; alt: string }> = ({ src, alt }) => {
  // Use the original URL. The Service Worker serves from cache when offline.
  // crossorigin="anonymous" ensures CORS headers are present so the SW
  // caches a non-opaque response that can be decoded when served offline.
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [retryKey, setRetryKey] = React.useState(0);
  const imgRef = useRef<HTMLImageElement>(null);

  // Listen for global retry signal (triggered on visibilitychange).
  // This is the key fix: when the app returns from background, we retry
  // loading images that previously failed. Without this, a failed image
  // stays as a placeholder forever because the SW cache may now have
  // the image (it was fetched by prefetchImages after the initial failure).
  React.useEffect(() => {
    const handleRetry = () => {
      if (loadFailed) {
        imageDiagnostics.retryCount++;
        setLoadFailed(false);
        setRetryKey((k) => k + 1);
      }
    };
    window.addEventListener('thai-rpg-retry-images', handleRetry);
    return () => window.removeEventListener('thai-rpg-retry-images', handleRetry);
  }, [loadFailed]);

  // If load failed, show placeholder — but ONLY until the next retry.
  // The visibilitychange handler will trigger a retry.
  if (loadFailed) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-200 dark:bg-slate-700 relative">
        <span className="text-3xl">🖼️</span>
        {/* Subtle retry indicator */}
        <span className="absolute bottom-1 right-1 text-[9px] text-slate-500">retry pending</span>
      </div>
    );
  }

  return (
    <img
      key={retryKey}
      ref={imgRef}
      src={src}
      alt={alt}
      className="w-full h-full object-cover"
      crossOrigin="anonymous"
      onError={() => {
        imageDiagnostics.lastError = `Failed to load: ${src}`;
        // Dedupe: the same URL can fail repeatedly (unversioned + versioned
        // renders, retry loops) and the list is diagnostic-only.
        if (!imageDiagnostics.brokenImages.includes(src)) imageDiagnostics.brokenImages.push(src);
        setLoadFailed(true);
      }}
    />
  );
};

// ===================== TOAST NOTIFICATION (auto-dismiss) =====================

const ToastNotification: React.FC<{ toast: string; onClear: () => void }> = ({ toast, onClear }) => {
  useEffect(() => {
    const timer = setTimeout(() => onClear(), 5000);
    return () => clearTimeout(timer);
  }, [toast, onClear]);

  return (
    <div className="fixed top-16 left-4 right-4 z-50 bg-amber-100 dark:bg-amber-900/80 border border-amber-300 dark:border-amber-700 rounded-xl p-3 shadow-lg flex items-center justify-between">
      <p className="text-sm text-amber-800 dark:text-amber-200">{toast}</p>
      <button onClick={onClear}
        className="ml-2 p-1 hover:bg-amber-200 dark:hover:bg-amber-800 rounded transition-colors">
        <X className="w-4 h-4 text-amber-700 dark:text-amber-300" />
      </button>
    </div>
  );
};

// ===================== HEADER =====================

const Header: React.FC<{
  showGearIcon: boolean;
  showNextScenario: boolean;
  doneCount: number;
  dueCount: number;
  newCount: number;
  leftCount: number;
  episodesUnplayed: number;
  dateshift: number;
  showDateshift: boolean;
  turnIndicator?: string | null;
  onTapGear: () => void;
  onTapNextScenario: () => void;
  onTapHome?: (() => void) | null;
}> = ({ showGearIcon, showNextScenario, doneCount, dueCount, newCount, leftCount, episodesUnplayed, dateshift, showDateshift, turnIndicator, onTapGear, onTapNextScenario, onTapHome }) => (
  <header className="fixed top-0 left-0 right-0 h-14 bg-white dark:bg-slate-900 flex items-center justify-between px-2 z-40 shadow-md">
    {/* Left: Next Scenario button, or a home escape hatch while inside a level */}
    <div className="flex items-center">
      {showNextScenario && (
        <button onClick={onTapNextScenario} className="p-2 rounded-full hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors" aria-label="Next scenario" title="Next scenario">
          <FastForward className="w-6 h-6 text-slate-700 dark:text-slate-300" />
        </button>
      )}
      {onTapHome && (
        <button onClick={onTapHome} className="p-2 rounded-full hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors" aria-label="Home — leave the night" title="Home — leave the night">
          <Home className="w-6 h-6 text-slate-700 dark:text-slate-300" />
        </button>
      )}
    </div>
    {/* Center: Stats */}
    <div className="flex-1 flex items-center justify-center gap-2 text-xs flex-wrap">
      {turnIndicator && (
        <span className="px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold uppercase tracking-wide">{turnIndicator}</span>
      )}
      <span className="text-slate-500">Done:<span className="text-green-600 dark:text-green-400 ml-1">{doneCount}</span></span>
      <span className="text-slate-500">Due:<span className="text-yellow-600 dark:text-yellow-400 ml-1">{dueCount}</span></span>
      <span className="text-slate-500">New:<span className="text-blue-600 dark:text-blue-400 ml-1">{newCount}</span></span>
      <span className="text-slate-500">Left:<span className="text-purple-600 dark:text-purple-400 ml-1">{leftCount}</span></span>
      {episodesUnplayed > 0 && (
        <span className="text-slate-500">Ep:<span className="text-pink-600 dark:text-pink-400 ml-1">{episodesUnplayed}</span></span>
      )}
      {showDateshift && <span className="text-slate-500">Shift:<span className="text-orange-600 dark:text-orange-400 ml-1">{dateshift}</span></span>}
    </div>
    {/* Right: Settings gear */}
    {showGearIcon && (
      <button onClick={onTapGear} className="p-2 rounded-full hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors" aria-label="Open settings">
        <Settings className="w-6 h-6 text-slate-700 dark:text-slate-300" />
      </button>
    )}
  </header>
);

// ===================== INFO CARD (Place / Character) =====================

const InfoCard: React.FC<{
  label: string;
  name: string;
  description?: string;
  picture?: string;
}> = ({ label, name, description, picture }) => {
  if (!name) return null;
  const imgUrl = picture && picture.startsWith('/') ? `${CMS_BASE}${picture}` : picture;
  return (
    <div className="flex-1 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden flex flex-col">
      {/* Label header */}
      <div className="px-3 py-2 bg-slate-200/50 dark:bg-slate-700/50 border-b border-slate-200 dark:border-slate-700">
        <p className="text-xs uppercase tracking-wider text-slate-600 dark:text-slate-400">{label}</p>
      </div>
      <div className="w-full aspect-[4/3] bg-slate-200 dark:bg-slate-700 flex items-center justify-center overflow-hidden">
        {imgUrl ? (
          <CachedImage src={imgUrl} alt={name} />
        ) : (
          <span className="text-3xl">{label === 'Place' ? '📍' : '👤'}</span>
        )}
      </div>
      <div className="p-3 flex flex-col items-center text-center flex-1">
        <p className="text-base font-semibold text-amber-600 dark:text-amber-300">{name}</p>
        {description && (
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">{description}</p>
        )}
      </div>
    </div>
  );
};

// ===================== LINE CARD =====================

const LineCard: React.FC<{
  line: any;
  character: any;
  place: any;
  isNarrator: boolean;
}> = ({ line, character, place, isNarrator }) => {
  if (!line) return null;
  let dialogue = line.dialogue || '';
  const charMatch = dialogue.match(/^(?:char_)?([\w\s]+):\s*(.+)$/);
  const dialogueText = charMatch ? charMatch[2] : dialogue;

  return (
    <div className="flex flex-col items-center w-full max-w-md mx-auto">
      {(() => {
        const sd = line.stage_directions;
        if (!sd) return null;
        const arr = Array.isArray(sd) ? sd : (typeof sd === 'string' && sd.trim() ? [sd] : []);
        if (arr.length === 0) return null;
        return (
          <div className="w-full mb-3 p-3 bg-slate-100/60 dark:bg-slate-800/60 rounded-lg border-l-2 border-amber-500">
            {arr.map((s: string, i: number) => (
              <p key={i} className="text-amber-700/80 dark:text-amber-300/80 text-sm italic">{s}</p>
            ))}
          </div>
        );
      })()}

      <div className="w-full bg-white dark:bg-slate-800 rounded-xl shadow-lg p-5 mb-4">
        <p className="text-lg text-slate-900 dark:text-white leading-relaxed">{dialogueText}</p>
      </div>

      {!isNarrator && (place || character) && (
        <div className="w-full flex gap-3">
          {place && (
            <InfoCard label="Place" name={place.name} description={place.description} picture={place.picture} />
          )}
          {character && (
            <InfoCard label="Character" name={character.name} description={character.description} picture={character.picture} />
          )}
        </div>
      )}
    </div>
  );
};

// ===================== CHOICE CARD =====================

const ChoiceCard: React.FC<{
  decision: any;
  attributes: Record<string, any>;
  onTapChoice: (index: number) => void;
}> = ({ decision, attributes, onTapChoice }) => {
  if (!decision) return null;
  return (
    <div className="w-full max-w-md mx-auto">
      {decision.line && (
        <LineCard line={decision.line} character={null} place={null} isNarrator={true} />
      )}
      <div className="space-y-3 mt-4">
        {decision.choices?.map((choice: any, i: number) => {
          const outcomeAttribute = choice.pass_outcome?.attribute
            ? (attributes[choice.pass_outcome.attribute]?.name || choice.pass_outcome.attribute).replace('attribute_', '')
            : null;
          return (
            <button key={i} onClick={() => onTapChoice(i)}
              className="w-full p-4 bg-white dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-600 hover:border-amber-500 rounded-xl transition-colors text-left">
              <div className="flex items-center justify-between">
                <span className="text-slate-900 dark:text-white font-medium">{choice.description}</span>
                <ChevronRight className="w-5 h-5 text-slate-500" />
              </div>
              <div className="flex items-center gap-2 mt-1.5">
                {choice.difficulty !== undefined && (
                  <span className="text-[10px] px-2 py-0.5 bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-400 rounded-full capitalize">
                    {typeof choice.difficulty === 'number' ? (['easy', 'medium', 'hard'][choice.difficulty] || choice.difficulty) : choice.difficulty}
                  </span>
                )}
                {outcomeAttribute && (
                  <span className="text-[10px] px-2 py-0.5 bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 rounded-full">
                    {outcomeAttribute}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};

// ===================== QUIZ CARD =====================

const QuizCard: React.FC<{
  currentCard: any;
  showingAnswer: boolean;
  schedulePreview: any;
  currentActTag: string | null;
  b4TagChips?: Array<{ label: string; kind: string; tagId?: string }> | null;
  quizCardDueDate: string | null;
  onShowAnswer: () => void;
  onRateCard: (cardId: string, quality: number) => void;
  onSpeakThai: (text: string) => void;
  onSpeakCard: () => void;
}> = ({ currentCard, showingAnswer, schedulePreview, currentActTag, b4TagChips, quizCardDueDate, onShowAnswer, onRateCard, onSpeakThai, onSpeakCard }) => {
  if (!currentCard) {
    return (
      <div className="text-center p-8">
        <div className="text-6xl mb-4">🎉</div>
        <h2 className="text-2xl font-bold text-slate-900 dark:text-white mb-2">All Caught Up!</h2>
        <p className="text-slate-600 dark:text-slate-400">No cards due for review.</p>
      </div>
    );
  }

  const isThaiFront = currentCard.direction === 'thai-eng';

  React.useEffect(() => {
    if (!currentCard) return;
    if (isThaiFront && currentCard.front) onSpeakThai(currentCard.front);
  }, [currentCard.id]);

  React.useEffect(() => {
    if (!currentCard || !showingAnswer) return;
    if (!isThaiFront && currentCard.back) onSpeakThai(currentCard.back);
  }, [showingAnswer]);

  return (
    <div className="flex flex-col items-center w-full max-w-md mx-auto">
      <div className="w-full bg-white dark:bg-slate-800 rounded-2xl shadow-xl overflow-hidden mb-4">
        <div className="flex items-center justify-between px-4 py-2 bg-slate-200 dark:bg-slate-700 border-b border-slate-300 dark:border-slate-600">
          <button onClick={onSpeakCard}
            className="p-1.5 rounded-lg hover:bg-slate-300 dark:hover:bg-slate-600 transition-colors" title="Replay pronunciation">
            <Volume2 className="w-4 h-4 text-slate-600 dark:text-slate-400" />
          </button>
          <div className="flex items-center gap-2">
            {showingAnswer && b4TagChips && b4TagChips.length > 0 && (
              <span data-testid="b4-card-tag-chips" className="inline-flex flex-wrap items-center justify-end gap-1 max-w-[70%]">
                {b4TagChips.map((ch, ci) => (
                  <span
                    key={ci}
                    data-testid={`b4-tag-chip-${ci}`}
                    data-chip-kind={ch.kind}
                    title={ch.kind === 'action' ? 'Action tag' : ch.kind === 'triplet' ? 'Card tag' : 'Shared tag'}
                    className={`text-[10px] px-1.5 py-0.5 rounded ${ch.kind === 'action' ? 'bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300' : 'bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300'}`}
                  >{ch.label}</span>
                ))}
              </span>
            )}
            {showingAnswer && !(b4TagChips && b4TagChips.length > 0) && currentActTag && (
              <span className="text-[10px] px-1.5 py-0.5 bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 rounded">{currentActTag}</span>
            )}
            {quizCardDueDate && (
              <span className={`text-[10px] px-1.5 py-0.5 rounded ${
                quizCardDueDate === 'New card' ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300' :
                quizCardDueDate.includes('again') ? 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300' :
                'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300'
              }`}>{quizCardDueDate}</span>
            )}
          </div>
        </div>
        <div className="p-6 min-h-[120px] flex items-center justify-center">
          <div className="text-center">
            <p className="text-2xl font-bold text-slate-900 dark:text-white mb-2">{currentCard.front}</p>
            {showingAnswer && (
              <div className="mt-4 pt-4 border-t border-slate-300 dark:border-slate-600">
                <p className="text-xl text-green-600 dark:text-green-400 mb-2">{currentCard.back}</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {!showingAnswer ? (
        <button onClick={onShowAnswer}
          className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl transition-colors flex items-center justify-center gap-2">
          <Eye className="w-5 h-5" /> Show Answer
        </button>
      ) : (
        <div className="w-full grid grid-cols-4 gap-2">
          {(['again', 'hard', 'good', 'easy'] as const).map((rating) => (
            <button key={rating}
              onClick={() => onRateCard(currentCard.id, rating === 'again' ? 1 : rating === 'hard' ? 3 : rating === 'good' ? 4 : 5)}
              className={`py-2 px-1 rounded-xl text-white font-semibold text-xs leading-tight transition-colors ${
                rating === 'again' ? 'bg-red-600 hover:bg-red-700' :
                rating === 'hard' ? 'bg-orange-600 hover:bg-orange-700' :
                rating === 'good' ? 'bg-blue-600 hover:bg-blue-700' :
                'bg-green-600 hover:bg-green-700'
              }`}>
              <div className="capitalize">{rating}</div>
              <div className="text-white/70 text-[10px]">
                {schedulePreview ? (rating === 'again' && schedulePreview.againIsDelay ? `${schedulePreview.again} cards` : `${schedulePreview[rating]}d`) : '-'}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

// ===================== FOOTER =====================

const Footer: React.FC<{
  attributeScores: Record<string, number>;
  attributes: Record<string, any>;
}> = ({ attributeScores, attributes }) => {
  const allAttributeIds = Object.keys(attributes);
  if (allAttributeIds.length === 0) return null;
  return (
    <footer className="fixed bottom-0 left-0 right-0 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-700 z-40">
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-2 text-xs">
        {allAttributeIds.map((id) => {
          const score = attributeScores[id] || 0;
          const compactName = (attributes[id]?.name || id).replace(/^attribute_/, '').replace(/^The /, '').replace(/'/g, '');
          return (
            <span key={id} className="text-slate-600 dark:text-slate-400">
              {compactName}:<span className={`ml-0.5 font-bold ${score > 0 ? 'text-green-600 dark:text-green-400' : score < 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-400 dark:text-slate-600'}`}>{score > 0 ? '+' : ''}{score}</span>
            </span>
          );
        })}
      </div>
    </footer>
  );
};

// ===================== SETTINGS DRAWER =====================

interface SettingsDrawerProps {
  isOpen: boolean;
  dateshift: number;
  onClose: () => void;
  onSwipeDown: () => void;
  onCheckForUpdates: () => void;
  onCheckForNewContent?: () => void;
  onExportState: () => void;
  onImportState: (content: string) => void;
  onIncrementDateshift: () => void;
  onDecrementDateshift: () => void;
  onTapResetState: () => void;
  mostOverdueCardInfo: any;
  nextEpisodeInfo: any;
  contentBrowser: any;
  onOpenContentBrowser: () => void;
  onCloseContentBrowser: () => void;
}


// Live OTA download progress inside Settings (native only). Polls the OTA
// client's module-level progress object so parallel background downloads and
// manual taps show ONE shared bar instead of silent waiting.
const OtaProgressBar = () => {
  const [p, setP] = useState(() => getOtaProgress());
  useEffect(() => {
    const t = setInterval(() => setP(getOtaProgress()), 400);
    return () => clearInterval(t);
  }, []);
  if (!p || p.phase === 'idle') return null;
  const pct = p.total > 0 ? Math.min(100, Math.round((p.done / p.total) * 100)) : null;
  const label =
    p.phase === 'checking' ? 'Checking for update…' :
    p.phase === 'downloading' ? `Downloading update… ${p.done}/${p.total} files${pct !== null ? ` (${pct}%)` : ''}` :
    p.phase === 'installing' ? 'Installing update…' :
    p.phase === 'done' ? 'Update ready — restarting…' : (p.message || 'Update failed');
  const barColor = p.phase === 'error' ? 'bg-red-500' : p.phase === 'done' ? 'bg-green-500' : 'bg-blue-500';
  return (
    <div className="px-1 pb-2 -mt-1">
      <div className="text-xs text-slate-600 dark:text-slate-300 mb-1">{label}</div>
      {pct !== null && p.phase !== 'error' && (
        <div className="w-full h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
          <div className={`h-full ${barColor} transition-all`} style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
};

const SettingsDrawer = ({ isOpen, dateshift, onClose, onSwipeDown, onCheckForUpdates, onExportState, onImportState, onIncrementDateshift, onDecrementDateshift, onTapResetState, mostOverdueCardInfo, nextEpisodeInfo, contentBrowser, onOpenContentBrowser, onCloseContentBrowser }: SettingsDrawerProps) => {
  const [diagnosticsOpen, setDiagnosticsOpen] = React.useState(false);
  const [dragOffset, setDragOffset] = React.useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const dragStart = useRef<{ y: number; scrollTop: number } | null>(null);

  const handleBackdropClick = (e: React.MouseEvent) => { if (e.target === e.currentTarget) onClose(); };
  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) { const reader = new FileReader(); reader.onload = (ev) => onImportState(ev.target?.result as string); reader.readAsText(file); }
    e.target.value = '';
  };

  // While the drawer is open, native browser pull-to-refresh must be
  // disabled (pulling the drawer down closes it — see touch handlers
  // below). Page refresh remains available when the drawer is closed.
  // `overflow: hidden` also stops the page behind the backdrop from scrolling.
  useEffect(() => {
    if (!isOpen) return;
    const prevOverscroll = document.body.style.overscrollBehaviorY;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overscrollBehaviorY = 'none';
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overscrollBehaviorY = prevOverscroll;
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  // Swipe-down-to-close, only when the drawer is scrolled to its top.
  // overscroll-contain on the panel stops scroll chaining, so pulling down
  // here never reaches the page's native pull-to-refresh.
  const handleTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    dragStart.current = { y: touch.clientY, scrollTop: panelRef.current?.scrollTop ?? 0 };
  };
  const handleTouchMove = (e: React.TouchEvent) => {
    if (!dragStart.current) return;
    const dy = e.touches[0].clientY - dragStart.current.y;
    if (dragStart.current.scrollTop <= 0 && dy > 0) {
      setDragOffset(Math.min(dy, 200));
    }
  };
  const handleTouchEnd = () => {
    if (dragStart.current && dragStart.current.scrollTop <= 0 && dragOffset > 80) {
      onSwipeDown();
    }
    dragStart.current = null;
    setDragOffset(0);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/50" onClick={handleBackdropClick}>
      <div
        ref={panelRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className="absolute bottom-0 left-0 right-0 bg-white dark:bg-slate-800 rounded-t-2xl shadow-2xl max-h-[85vh] overflow-y-auto overscroll-contain"
        style={dragOffset > 0 ? { transform: `translateY(${dragOffset}px)`, transition: 'none' } : { transform: undefined, transition: 'transform 150ms ease-out' }}
      >
        <div className="flex justify-center pt-3 pb-2"><div className="w-12 h-1.5 bg-slate-300 dark:bg-slate-600 rounded-full" /></div>
        <div className="flex items-center justify-between px-4 pb-4 border-b border-slate-200 dark:border-slate-700">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Settings</h2>
          <button onClick={onClose} className="p-2 rounded-full hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"><X className="w-5 h-5 text-slate-600 dark:text-slate-400" /></button>
        </div>

        {contentBrowser && contentBrowser.open && (
          <ContentBrowser browser={contentBrowser} onBack={onCloseContentBrowser} />
        )}
        {!(contentBrowser && contentBrowser.open) && (<>

        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-700">
          <p className="text-sm text-slate-600 dark:text-slate-400 mb-2">Dateshift (debugging)</p>
          <div className="flex items-center justify-center gap-4">
            <button onClick={onDecrementDateshift} className="p-2 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 rounded-lg"><Minus className="w-5 h-5 text-slate-900 dark:text-white" /></button>
            <span className="text-2xl font-bold text-slate-900 dark:text-white w-12 text-center">{dateshift}</span>
            <button onClick={onIncrementDateshift} className="p-2 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 rounded-lg"><Plus className="w-5 h-5 text-slate-900 dark:text-white" /></button>
          </div>
        </div>

        <div className="p-4 space-y-3">
          <button onClick={onOpenContentBrowser} className="w-full flex items-center gap-3 px-4 py-3 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 rounded-lg text-left">
            <BookOpen className="w-5 h-5 text-amber-600 dark:text-amber-400" /><span className="text-slate-900 dark:text-white">Browse content</span>
          </button>
          <button onClick={onCheckForUpdates} className="w-full flex items-center gap-3 px-4 py-3 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 rounded-lg text-left">
            <RefreshCw className="w-5 h-5 text-blue-600 dark:text-blue-400" /><span className="text-slate-900 dark:text-white">Check for updates</span>
          </button>
          <OtaProgressBar />
          <button onClick={onExportState} className="w-full flex items-center gap-3 px-4 py-3 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 rounded-lg text-left">
            <Download className="w-5 h-5 text-green-600 dark:text-green-400" /><span className="text-slate-900 dark:text-white">Export state</span>
          </button>
          <button onClick={() => fileInputRef.current?.click()} className="w-full flex items-center gap-3 px-4 py-3 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 rounded-lg text-left">
            <Upload className="w-5 h-5 text-orange-600 dark:text-orange-400" /><span className="text-slate-900 dark:text-white">Import state</span>
          </button>
          <input ref={fileInputRef} type="file" accept=".json,.md" onChange={handleFileSelect} className="hidden" />
          <button onClick={onTapResetState} className="w-full flex items-center gap-3 px-4 py-3 bg-red-600 hover:bg-red-700 rounded-lg text-left text-white font-semibold">
            <Trash2 className="w-5 h-5" /> Reset State
          </button>
        </div>

        {/* Episode Selection Diagnostics */}
        <div className="mx-4 mb-4 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
          <button onClick={() => setDiagnosticsOpen(!diagnosticsOpen)}
            className="w-full flex items-center justify-between px-4 py-3 bg-slate-100 dark:bg-slate-700/50 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors">
            <span className="text-sm font-medium text-slate-700 dark:text-slate-300">Episode Selection Diagnostics</span>
            <span className="text-slate-500 dark:text-slate-400">{diagnosticsOpen ? '▾' : '▸'}</span>
          </button>
          {diagnosticsOpen && (
            <div className="px-4 py-3 bg-white dark:bg-slate-800 text-sm space-y-3">
              <div>
                <p className="text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">Most overdue card</p>
                {mostOverdueCardInfo ? (
                  <div className="space-y-1">
                    <p className="text-slate-700 dark:text-slate-300">
                      <span className="font-medium">{mostOverdueCardInfo.front}</span>
                      {mostOverdueCardInfo.isAgain && <span className="ml-1 text-[10px] px-1.5 py-0.5 bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300 rounded">AGAIN</span>}
                      {mostOverdueCardInfo.isNew && <span className="ml-1 text-[10px] px-1.5 py-0.5 bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 rounded">NEW</span>}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">Due: {mostOverdueCardInfo.isNew ? 'New card' : mostOverdueCardInfo.isAgain ? 'Due now (again)' : `Day ${mostOverdueCardInfo.dueDate}`}</p>
                    {mostOverdueCardInfo.tags.length > 0 && <p className="text-xs text-slate-500 dark:text-slate-400">Tags: {mostOverdueCardInfo.tags.join(', ')}</p>}
                  </div>
                ) : <p className="text-slate-500 dark:text-slate-400 italic">No cards available</p>}
              </div>
              <div className="border-t border-slate-200 dark:border-slate-700 pt-2">
                <p className="text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">Next episode</p>
                {nextEpisodeInfo ? (
                  <div className="space-y-1">
                    <p className="text-slate-700 dark:text-slate-300 font-medium">{nextEpisodeInfo.title}</p>
                    <div className="flex flex-wrap gap-1">
                      {nextEpisodeInfo.acts.map((act: any) => (
                        <span key={act.actIndex} className="text-[10px] px-1.5 py-0.5 bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 rounded">Act {act.actIndex}: {act.tag}</span>
                      ))}
                    </div>
                  </div>
                ) : <p className="text-slate-500 dark:text-slate-400 italic">No episodes available</p>}
              </div>
            </div>
          )}
        </div>

        {/* Image Cache Diagnostics */}
        <ImageCacheDiagnostics />

        <div className="px-4 pb-6 text-center">
          <p className="text-sm text-slate-500">Swipe down to close</p>
        </div>

        </>)}
      </div>
    </div>
  );
};

// ===================== IMAGE CACHE DIAGNOSTICS =====================

const ImageCacheDiagnostics: React.FC = () => {
  const [open, setOpen] = React.useState(false);
  const [swCacheList, setSwCacheList] = React.useState<string>('checking...');
  const [contentCacheList, setContentCacheList] = React.useState<string>('checking...');
  const [swStats, setSwStats] = React.useState<Record<string, any>>({});
  const [swCacheUrls, setSwCacheUrls] = React.useState<string[]>([]);
  const [diagInfo, setDiagInfo] = React.useState<Record<string, any>>({});
  const [pwaInfo, setPwaInfo] = React.useState<Record<string, any>>({});
  const [storageInfo, setStorageInfo] = React.useState<Record<string, any>>({});
  const [storageBusy, setStorageBusy] = React.useState(false);

  // On-demand byte accounting: potentially hundreds of MB, so never run this
  // automatically on panel open. Opaque responses hide their real body size;
  // count them separately instead of pretending they occupy zero bytes.
  const measureCacheBytes = React.useCallback(async () => {
    setStorageBusy(true);
    try {
      const rows: any[] = [];
      const largest: any[] = [];
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        const requests = await cache.keys();
        let bytes = 0;
        let opaque = 0;
        for (const req of requests) {
          const response = await cache.match(req);
          if (!response) continue;
          if (response.type === 'opaque') { opaque++; continue; }
          const size = (await response.blob()).size;
          bytes += size;
          largest.push({ url: req.url, mb: Math.round(size / 104857.6) / 10 });
        }
        rows.push({ name, entries: requests.length, mb: Math.round(bytes / 104857.6) / 10, opaque });
      }
      rows.sort((a, b) => b.mb - a.mb);
      largest.sort((a, b) => b.mb - a.mb);
      setStorageInfo({ rows, largest: largest.slice(0, 8), measuredAt: new Date().toISOString() });
    } catch (e: any) {
      setStorageInfo({ error: e.message });
    } finally {
      setStorageBusy(false);
    }
  }, []);

  const refreshDiagnostics = React.useCallback(async () => {
    // PWA forensics (offline-death bug): install ID + SW heartbeat log +
    // registration state. Keys must stay in sync with Store.tsx.
    try {
      const hbRaw = localStorage.getItem('thai-rpg-2-swlog');
      const hb = hbRaw ? JSON.parse(hbRaw) : [];
      const regs = (await navigator.serviceWorker?.getRegistrations?.()) || [];
      const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : 'unsupported';
      const est: any = await navigator.storage?.estimate?.();
      const localBytes: Record<string, number> = {};
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;
        const app = key.startsWith('thai-rpg-2') ? 'thai-rpg-2'
          : key.startsWith('thai-rpg') ? 'v1'
          : key.startsWith('freeder') ? 'freeder' : 'other';
        localBytes[app] = (localBytes[app] || 0) + (key.length + (localStorage.getItem(key) || '').length) * 2;
      }
      const databases = (indexedDB as any).databases ? await (indexedDB as any).databases() : [];
      setPwaInfo({
        installId: (localStorage.getItem('thai-rpg-2-install-id') || 'MISSING').slice(0, 13),
        storagePersisted: persisted,
        registrations: regs.map((r: any) => `${r.scope} [${r.active?.state || (r.installing ? 'installing' : 'none')}]`),
        storageUsageMB: est?.usage != null ? Math.round(est.usage / 1048576) : 'unsupported',
        storageQuotaMB: est?.quota != null ? Math.round(est.quota / 1048576) : 'unsupported',
        usageDetailsMB: est?.usageDetails ? Object.fromEntries(Object.entries(est.usageDetails)
          .map(([k, v]) => [k, Math.round(Number(v) / 104857.6) / 10])) : 'unsupported',
        localStorageKB: Object.fromEntries(Object.entries(localBytes).map(([k, v]) => [k, Math.round(v / 102.4) / 10])),
        indexedDBs: databases.map((d: any) => `${d.name} v${d.version}`),
        // Newest first for reading on a phone.
        swlog: hb.slice(-25).reverse(),
      });
    } catch (e: any) {
      setPwaInfo({ error: e.message });
    }
    try {
      const cacheNames = await caches.keys();
      const contentCacheName = cacheNames.find((n) => n.includes('lek2-content'));
      if (contentCacheName) {
        const cache = await caches.open(contentCacheName);
        const keys = await cache.keys();
        setContentCacheList(keys.map((r) => r.url).join(', ') || 'empty');
      } else {
        setContentCacheList('NO content cache');
      }
      // v2 cache names are lek2-* (not thai-rpg-*). Count EVERY app cache so
      // "empty" versus "deleted" stays visible rather than a name-filter bug.
      const swCacheNames = cacheNames.filter((n) => n.startsWith('lek2') && !n.includes('content'));
      if (swCacheNames.length) {
        const summaries: string[] = [];
        let firstUrls: string[] = [];
        for (const name of swCacheNames) {
          const cache = await caches.open(name);
          const keys = await cache.keys();
          const imgs = keys.filter((r) => r.url.match(/\.(png|jpg|jpeg)(\?|$)/));
          summaries.push(`${name}: ${imgs.length} images / ${keys.length} entries`);
          if (!firstUrls.length) firstUrls = keys.map((r) => r.url);
        }
        setSwCacheList(summaries.join(' | '));
        setSwCacheUrls(firstUrls);
      } else {
        setSwCacheList(`NO lek2 caches (all: ${cacheNames.join(', ') || 'none'})`);
      }
    } catch (e: any) {
      setSwCacheList('Err: ' + e.message);
    }
    try {
      const ctrl = navigator.serviceWorker?.controller;
      if (ctrl) {
        const p1 = new Promise<Record<string, any>>((res) => {
          const h = (ev: MessageEvent) => { if (ev.data?.type === 'SW_STATS') { navigator.serviceWorker.removeEventListener('message', h); res(ev.data.stats); } };
          navigator.serviceWorker.addEventListener('message', h);
          ctrl.postMessage('GET_SW_STATS');
          setTimeout(() => res({}), 2000);
        });
        const p2 = new Promise<string[]>((res) => {
          const h = (ev: MessageEvent) => { if (ev.data?.type === 'SW_CACHE_LIST') { navigator.serviceWorker.removeEventListener('message', h); res(ev.data.urls || []); } };
          navigator.serviceWorker.addEventListener('message', h);
          ctrl.postMessage('GET_SW_CACHE_LIST');
          setTimeout(() => res([]), 2000);
        });
        const [s, u] = await Promise.all([p1, p2]);
        // Humanize the SW start time so an all-zeros stat block is
        // recognizable as "SW restarted, counters reset" rather than "broken"
        if (s && s.startedAt) s.startedAt = new Date(s.startedAt).toISOString();
        setSwStats(s);
        if (u.length) setSwCacheUrls(u);
      }
    } catch (e: any) {
      setSwStats({ err: e.message });
    }
    setDiagInfo({
      lastHidden: imageDiagnostics.lastHidden ? new Date(imageDiagnostics.lastHidden).toISOString() : 'never',
      lastShown: imageDiagnostics.lastShown ? new Date(imageDiagnostics.lastShown).toISOString() : 'never',
      retryCount: imageDiagnostics.retryCount,
      brokenImages: imageDiagnostics.brokenImages,
      lastError: imageDiagnostics.lastError,
      swController: !!navigator.serviceWorker?.controller,
      online: navigator.onLine,
    });
  }, []);

  React.useEffect(() => { if (open) refreshDiagnostics(); }, [open, refreshDiagnostics]);

  return (
    <div className="mx-4 mb-4 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
      <button onClick={() => setOpen(!open)} className="w-full flex items-center justify-between px-4 py-3 bg-slate-100 dark:bg-slate-700/50 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors">
        <span className="text-sm font-medium text-slate-700 dark:text-slate-300">Image Cache Diagnostics</span>
        <span className="text-slate-500 dark:text-slate-400">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="px-4 py-3 bg-white dark:bg-slate-800 text-sm space-y-3">
          <div>
            <p className="text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">Content Cache</p>
            <p className="text-xs text-slate-700 dark:text-slate-300 font-mono break-all">{contentCacheList}</p>
          </div>
          <div className="border-t border-slate-200 dark:border-slate-700 pt-2">
            <p className="text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">SW Cache</p>
            <p className="text-xs text-slate-700 dark:text-slate-300 font-mono">{swCacheList}</p>
            {swCacheUrls.length > 0 && (
              <details className="mt-1"><summary className="text-[10px] text-slate-500 cursor-pointer">{swCacheUrls.length} URLs</summary>
                <ul className="text-[9px] text-slate-500 font-mono max-h-24 overflow-y-auto">{swCacheUrls.map((u, i) => <li key={i}>{u}</li>)}</ul>
              </details>
            )}
          </div>
          <div className="border-t border-slate-200 dark:border-slate-700 pt-2">
            <p className="text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">SW Internal Stats</p>
            <pre className="text-[10px] text-slate-500 dark:text-slate-400 font-mono overflow-x-auto whitespace-pre-wrap break-all">{JSON.stringify(swStats, null, 2)}</pre>
          </div>
          <div className="border-t border-slate-200 dark:border-slate-700 pt-2">
            <p className="text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">PWA Storage (offline-bug forensics)</p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono break-all">
              install {String(pwaInfo.installId ?? '…')} · persisted {String(pwaInfo.storagePersisted ?? '…')}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono break-all mt-1">
              regs: {(pwaInfo.registrations || []).length === 0 ? 'NONE' : (pwaInfo.registrations || []).join(' | ')}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono break-all mt-1">
              origin usage {String(pwaInfo.storageUsageMB ?? '…')} MB · quota {String(pwaInfo.storageQuotaMB ?? '…')} MB (ceiling, not free space)
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono break-all mt-1">
              by type (MB): {JSON.stringify(pwaInfo.usageDetailsMB ?? {})}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono break-all mt-1">
              localStorage (KB): {JSON.stringify(pwaInfo.localStorageKB ?? {})} · IndexedDB: {(pwaInfo.indexedDBs || []).join(', ') || 'none/unknown'}
            </p>
            <button onClick={measureCacheBytes} disabled={storageBusy}
              className="mt-2 px-3 py-2 bg-slate-100 dark:bg-slate-700/50 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-lg text-xs transition-colors disabled:opacity-50">
              {storageBusy ? 'Measuring cache bytes…' : 'Measure cache bytes'}
            </button>
            {storageInfo.error && <p className="text-[10px] text-red-500 font-mono mt-1">{storageInfo.error}</p>}
            {Array.isArray(storageInfo.rows) && (
              <div className="mt-2">
                {storageInfo.rows.map((r: any) => (
                  <p key={r.name} className="text-[10px] text-slate-500 dark:text-slate-400 font-mono break-all">
                    {r.name}: {r.mb} MB, {r.entries} entries{r.opaque ? `, ${r.opaque} opaque (size unavailable)` : ''}
                  </p>
                ))}
                {storageInfo.largest?.length > 0 && (
                  <details className="mt-1">
                    <summary className="text-[10px] text-slate-500 cursor-pointer">Largest measurable entries</summary>
                    <ul className="text-[9px] text-slate-500 dark:text-slate-400 font-mono max-h-32 overflow-y-auto">
                      {storageInfo.largest.map((e: any, i: number) => <li key={i} className="break-all">{e.mb} MB — {e.url}</li>)}
                    </ul>
                  </details>
                )}
              </div>
            )}
            {Array.isArray(pwaInfo.swlog) && pwaInfo.swlog.length > 0 && (
              <details className="mt-1" open>
                <summary className="text-[10px] text-slate-500 cursor-pointer">SW heartbeat (newest first)</summary>
                <ul className="text-[9px] text-slate-500 dark:text-slate-400 font-mono max-h-40 overflow-y-auto">
                  {pwaInfo.swlog.map((e: any, i: number) => (
                    <li key={i}>{String(e.t).slice(5, 16).replace('T', ' ')} {e.ev}{e.detail !== undefined ? ' ' + JSON.stringify(e.detail) : ''}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
          <div className="border-t border-slate-200 dark:border-slate-700 pt-2">
            <p className="text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">Image Diagnostics</p>
            <pre className="text-[10px] text-slate-500 dark:text-slate-400 font-mono overflow-x-auto whitespace-pre-wrap break-all">{JSON.stringify(diagInfo, null, 2)}</pre>
          </div>
          <div className="flex gap-2">
            <button onClick={() => window.dispatchEvent(new CustomEvent('thai-rpg-retry-images'))} className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-amber-100 dark:bg-amber-900/30 hover:bg-amber-200 dark:hover:bg-amber-900/50 text-amber-700 dark:text-amber-300 rounded-lg text-xs transition-colors">
              <Image className="w-4 h-4" /> Retry Images
            </button>
            <button onClick={refreshDiagnostics} className="flex items-center justify-center gap-2 px-3 py-2 bg-slate-100 dark:bg-slate-700/50 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-lg text-xs transition-colors">
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

// ===================== MAIN VIEW =====================

// =====================
// D2: turn-based demo level screens
// =====================

const imgUrl = (picture: string | null | undefined) => {
  if (!picture) return null;
  const base = picture.startsWith('/') ? `${CMS_BASE}${picture}` : picture;
  // Art versioning: replacing an image under an unchanged path must change
  // the URL, or the SW cache serves the stale bytes forever (2026-12-15:
  // narrator.jpg stung us twice). Bump ART_VERSION on every art change.
  if (base.includes('/img/') && !base.includes('?v=')) return `${base}?v=${ART_VERSION}`;
  return base;
};

// Small-card thumbnails: the full-res murals carry fine white airbrush
// highlights that alias into "sprinkled white pixels" when shrunk by the
// browser. Pre-downscaled thumbs (public/cms/img/thumbs/) average that
// detail away. Falls back to the full URL if no thumb exists.
const thumbUrl = (picture: string | null | undefined) => {
  const full = imgUrl(picture);
  if (!full) return null;
  if (!full.includes('/img/')) return full;
  return full.replace('/img/', '/img/thumbs/');
};

const LongPressCard: React.FC<{
  selected: boolean; kind: string; name: string; picture?: string;
  onTap: () => void; onLongPress: () => void;
}> = ({ selected, kind, name, picture, onTap, onLongPress }) => {
  const timer = useRef<number | null>(null);
  const start = () => { timer.current = window.setTimeout(onLongPress, 450); };
  const cancel = () => { if (timer.current) { window.clearTimeout(timer.current); timer.current = null; } };
  return (
    <button
      onClick={onTap}
      onTouchStart={start} onTouchEnd={cancel} onTouchMove={cancel}
      onMouseDown={start} onMouseUp={cancel} onMouseLeave={cancel}
      className={`relative flex flex-col items-center p-2 rounded-xl border-2 transition-all ${selected ? 'border-amber-500 -translate-y-0.5 shadow-md shadow-amber-500/20' : 'border-slate-200 dark:border-slate-700'}`}
    >
      <span className="absolute top-1 left-2 text-[9px] uppercase tracking-wider text-slate-400">{kind}</span>
      {thumbUrl(picture) && <img src={thumbUrl(picture)!} alt="" className="w-16 h-16 rounded-lg object-cover" draggable={false} />}
      <span className="text-xs mt-1 text-slate-800 dark:text-slate-200 text-center">{name}</span>
    </button>
  );
};

// D6 quest log: the explicit objective, always visible during the player's
// move. Current stage highlighted, completed stages ticked, collected clues
// listed, the FRC's own goal tracked, and the rounds gate shown as a counter.
const QuestLogCard: React.FC<{ quest: any }> = ({ quest }) => {
  const current = (quest.stages || []).find((s: any) => s.current);
  return (
    <div className="mb-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-300 dark:border-amber-800 rounded-xl p-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">Quest</p>
      <p className="text-sm text-slate-800 dark:text-slate-100 leading-relaxed mt-0.5">{quest.statement}</p>
      <div className="mt-2 space-y-1">
        {(quest.stages || []).map((s: any) => (
          <p key={s.id} className={`text-xs leading-relaxed ${s.done ? 'text-slate-600 dark:text-slate-300' : s.current ? 'text-slate-900 dark:text-white font-medium' : 'text-slate-400 dark:text-slate-500'}`}>
            {s.done ? '✓ ' : s.current ? '▸ ' : '· '}
            {s.done ? (s.memory || 'settled — the night has moved on')
              : s.current ? 'the night’s open thread — clues below'
              : 'not yet discovered'}
            {s.current && s.gateTurns && <span className="block pl-3 text-slate-500 dark:text-slate-400 font-normal">(its moment comes when the rounds are done — {quest.rounds.taken}/{quest.rounds.total})</span>}
          </p>
        ))}
      </div>
      {current && !current.gateTurns && quest.rounds.taken < quest.rounds.total && (
        <p className="text-[11px] text-slate-400 mt-1.5">Rounds of the night: {quest.rounds.taken}/{quest.rounds.total}</p>
      )}
      {(quest.clues || []).length > 0 && (
        <div className="mt-2 pt-2 border-t border-amber-200 dark:border-amber-800">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-500">Clues gathered</p>
          <ul className="mt-0.5 space-y-0.5">
            {quest.clues.map((c: string, i: number) => <li key={i} className="text-xs italic text-slate-600 dark:text-slate-300 leading-relaxed">— {c}</li>)}
          </ul>
        </div>
      )}
      {quest.frcGoal && (
        <p className={`text-[11px] mt-2 ${quest.frcGoal.met ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}`}>
          {quest.frcGoal.who}'s own want: {quest.frcGoal.objective} {quest.frcGoal.met ? '— the way is open for them now.' : ''}
        </p>
      )}
    </div>
  );
};

// BETA-2 P5 logbook: the quest log becomes a collapsible accordion, collapsed
// by default. Collapsed, it carries exactly one line — the latest clue if
// any have been gathered, else the current stage's objective. Expanded, it
// shows the full quest log. Nothing essential may live only in the logbook:
// the one-liner always names the live thread.
const B2QuestLog: React.FC<{ quest: any }> = ({ quest }) => {
  const [open, setOpen] = React.useState(false);
  // WIP from a concurrent session (P5 logbook): `current` is not consumed yet.
  // Underscore keeps noUnusedLocals quiet WITHOUT deleting the in-progress work.
  const _current = (quest.stages || []).find((s: any) => s.current);
  void _current; // WIP placeholder read (concurrent session's P5 logbook work)
  const clues = quest.clues || [];
  const latest = clues.length ? clues[clues.length - 1] : quest.statement;
  if (quest.isB4Logbook) {
    const outerLabel = (quest.rows && quest.rows[0] && quest.rows[0].label) || quest.statement;
    return (
      <div data-testid="b4-nested-logbook" className="mb-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-300 dark:border-amber-800 rounded-xl overflow-hidden">
        <button onClick={() => setOpen(!open)} aria-expanded={open} data-testid="b4-logbook-toggle"
          className="w-full flex items-center gap-2 p-3 text-left hover:bg-amber-100/60 dark:hover:bg-amber-900/30 transition-colors">
          <BookOpen className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-400" />
          <span className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed flex-1 min-w-0">
            <b className="text-amber-700 dark:text-amber-400">Outer want — </b>
            <span className="italic">{outerLabel}</span>
          </span>
          {open ? <ChevronUp className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-400" /> : <ChevronDown className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-400" />}
        </button>
        {open && (
          <div className="px-3 pb-3 space-y-1.5">
            {(quest.rows || []).map((r: any, i: number) => (
              <p
                key={i}
                data-testid={`b4-log-row-${i}`}
                data-done={r.done ? 'true' : 'false'}
                data-revealed={r.revealed ? 'true' : 'false'}
                className={`text-xs leading-relaxed ${i === 1 ? 'pl-4' : i === 2 ? 'pl-8' : ''} ${r.done ? 'text-slate-500 dark:text-slate-400' : r.revealed ? 'text-slate-900 dark:text-white font-medium' : 'text-slate-400 dark:text-slate-500 italic'}`}
              >
                {r.done ? '✓ ' : r.revealed ? '▸ ' : '↳ '}
                {r.revealed ? r.label : '(undiscovered step)'}
              </p>
            ))}
            {quest.frcGoal && (
              <p className={`text-[11px] pt-1 ${quest.frcGoal.met ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}`}>
                {quest.frcGoal.who}'s own want: {quest.frcGoal.objective} {quest.frcGoal.met ? `— settled${quest.frcGoal.rewardName ? ` (reward: ${quest.frcGoal.rewardName})` : ''}.` : ''}
              </p>
            )}
            {clues.length > 0 && (
              <div className="mt-2 pt-2 border-t border-amber-200 dark:border-amber-800">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-500">Clues gathered</p>
                <ul className="mt-0.5 space-y-0.5">
                  {clues.map((c: string, i: number) => <li key={i} className="text-xs italic text-slate-600 dark:text-slate-300 leading-relaxed">— {c}</li>)}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="mb-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-300 dark:border-amber-800 rounded-xl overflow-hidden">
      <button onClick={() => setOpen(!open)} aria-expanded={open}
        className="w-full flex items-center gap-2 p-3 text-left hover:bg-amber-100/60 dark:hover:bg-amber-900/30 transition-colors">
        <BookOpen className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-400" />
        <span className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed flex-1 min-w-0">
          <b className="text-amber-700 dark:text-amber-400">Logbook — </b>
          <span className="italic">{latest}</span>
        </span>
        {open ? <ChevronUp className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-400" /> : <ChevronDown className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-400" />}
      </button>
      {open && (
        <div className="px-2 pb-2">
          <QuestLogCard quest={quest} />
        </div>
      )}
    </div>
  );
};

const LevelLineCard: React.FC<{ name: string; picture?: string | null; line: any; placePicture?: string | null }> = ({ name, picture, line, placePicture }) => (
  <div className="bg-white dark:bg-slate-900 rounded-2xl shadow p-4">
    {placePicture && imgUrl(placePicture) && (
      <div className="w-full h-56 md:h-80 overflow-hidden rounded-xl mb-3">
        <img src={imgUrl(placePicture)!} alt="" className="w-full h-full object-cover" />
      </div>
    )}
    <div className="flex items-center gap-3 mb-2">
      {picture && imgUrl(picture)
        ? <img src={thumbUrl(picture)!} alt="" className="w-11 h-11 rounded-lg object-cover" />
        : <div className="w-11 h-11 rounded-lg bg-slate-200 dark:bg-slate-700" />}
      <span className="font-semibold text-amber-700 dark:text-amber-400">{name}</span>
    </div>
    {line.stage_directions && (Array.isArray(line.stage_directions) ? line.stage_directions : [line.stage_directions]).length > 0 && (
      <p className="text-xs italic text-teal-700 dark:text-teal-400 mb-2">{(Array.isArray(line.stage_directions) ? line.stage_directions : [line.stage_directions]).join(' · ')}</p>
    )}
    <p className="text-slate-800 dark:text-slate-100 text-lg md:text-xl leading-relaxed">{line.dialogue}</p>
  </div>
);


const B4BeatsBlock: React.FC<{ beats: any[]; placePicture?: string | null }> = ({ beats, placePicture }) => (
  <div data-testid="b4-beats" className="bg-white dark:bg-slate-900 rounded-2xl shadow p-4 space-y-3">
    {placePicture && imgUrl(placePicture) && (
      <div className="w-full h-48 md:h-64 overflow-hidden rounded-xl">
        <img src={imgUrl(placePicture)!} alt="" className="w-full h-full object-cover" />
      </div>
    )}
    {beats.map((b: any, i: number) => b.type === 'sd' ? (
      <p key={i} className="text-sm italic text-teal-700 dark:text-teal-300 leading-relaxed">*{b.text}*</p>
    ) : (
      <div key={i} className="flex items-start gap-3">
        {thumbUrl(b.speakerPicture) && <img src={thumbUrl(b.speakerPicture)!} alt="" className="w-10 h-10 rounded-lg object-cover shrink-0 mt-0.5" />}
        <div className="min-w-0">
          {b.speakerName && <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">{b.speakerName}</p>}
          <p className="text-slate-800 dark:text-slate-100 text-base md:text-lg leading-relaxed">{b.text}</p>
        </div>
      </div>
    ))}
  </div>
);

// ---------- BETA-2: container scene, footer Lek, drawer, FAB ----------

// Long-press/tap split (same 450ms contract as LongPressCard).
const useLongPress = (onTap: () => void, onLongPress: () => void) => {
  const timer = useRef<number | null>(null);
  const start = () => { timer.current = window.setTimeout(onLongPress, 450); };
  const cancel = () => { if (timer.current) { window.clearTimeout(timer.current); timer.current = null; } };
  return {
    onClick: onTap,
    onTouchStart: start, onTouchEnd: cancel, onTouchMove: cancel,
    onMouseDown: start, onMouseUp: cancel, onMouseLeave: cancel,
  };
};

// A badge chip (object inside a container, or in Lek's pockets). Slate ring
// = read-only (inside containers); indigo ring = selectable (Lek's pocket).
const B2Badge: React.FC<{
  o: any; selectable: boolean; selected: boolean; disabled: boolean; highlighted?: boolean; tile?: boolean;
  onTap: () => void; onInspect: () => void;
}> = ({ o, selectable, selected, disabled, highlighted, tile, onTap, onInspect }) => {
  const lp = useLongPress(disabled ? () => {} : onTap, onInspect);
  const isSelected = !!(selectable && selected);
  // Normal: light bg + dark text (dark mode: dark bg + light text). Selected
  // reverses foreground and background for maximum visual salience (item 6).
  const tone = isSelected
    ? 'bg-slate-900 !bg-slate-900 text-white !text-white border-slate-900 dark:bg-slate-100 dark:!bg-slate-100 dark:text-slate-900 dark:!text-slate-900 shadow-md scale-[1.04]'
    : highlighted
      ? 'bg-indigo-600 text-white border-indigo-500 ring-2 ring-indigo-500/60'
      : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300';
  if (tile) {
    return (
      <span {...lp}
        data-object-id={o.id}
        data-location={o.location || ''}
        data-selected={isSelected ? 'true' : 'false'}
        data-frc-highlight={highlighted ? 'true' : 'false'}
        data-tile="true"
        title={o.penalty ? 'distracting — working near this makes the check harder' : undefined}
        className={`relative inline-flex flex-col items-center justify-start w-[84px] min-h-[84px] rounded-lg border px-1 pt-1.5 pb-1 text-[10px] leading-tight transition-all ${tone} ${isSelected ? 'border-indigo-700' : o.penalty && !highlighted ? '!border-red-400 dark:!border-red-600' : selectable && !isSelected ? 'border-indigo-200 dark:border-indigo-800' : highlighted ? 'border-indigo-500' : 'border-slate-300 dark:border-slate-600'} ${disabled && !highlighted && !isSelected ? 'opacity-50' : ''}`}>
        {thumbUrl(o.picture) && <img src={thumbUrl(o.picture)!} alt="" className="w-10 h-10 rounded object-cover mb-1" draggable={false} />}
        <span className="line-clamp-2 text-center w-full break-words">{o.name}</span>
        {(o.penalty || o.modifier < 0) ? (
          <span title="container penalty — working near this makes the check harder" className="absolute -top-1 -right-1 inline-flex items-center justify-center w-4 h-4 rounded-full bg-red-500 text-white text-[9px] font-bold leading-none">−{Math.abs(o.modifier || 1)}</span>
        ) : o.modifier > 0 ? (
          <span title="object bonus — this helps the work" className="absolute -top-1 -right-1 inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-500 text-white text-[9px] font-bold leading-none">+{o.modifier}</span>
        ) : null}
      </span>
    );
  }
  return (
    <span {...lp}
      data-object-id={o.id}
      data-location={o.location || ''}
      data-selected={isSelected ? 'true' : 'false'}
      data-frc-highlight={highlighted ? 'true' : 'false'}
      title={o.penalty ? 'distracting — working near this makes the check harder' : undefined}
      className={`inline-flex items-center gap-1 rounded-md border pl-0.5 pr-1.5 py-0.5 text-[10px] transition-all ${tone} ${isSelected ? 'border-indigo-700' : o.penalty && !highlighted ? '!border-red-400 dark:!border-red-600' : selectable && !isSelected ? 'border-indigo-200 dark:border-indigo-800' : highlighted ? 'border-indigo-500' : 'border-slate-300 dark:border-slate-600'} ${disabled && !highlighted && !isSelected ? 'opacity-50' : ''}`}>
      {thumbUrl(o.picture) && <img src={thumbUrl(o.picture)!} alt="" className="w-5 h-5 rounded object-cover" draggable={false} />}
      <span className="max-w-[7rem] truncate">{o.name}</span>
      {/* Exactly ONE penalty chip (the old duplicate −1 rendered two). */}
      {o.penalty || o.modifier < 0 ? (
        <span title="container penalty — working near this makes the check harder" className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-red-500 text-white text-[9px] font-bold leading-none">−{Math.abs(o.modifier || 1)}</span>
      ) : o.modifier > 0 ? (
        <span title="object bonus — this helps the work" className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-500 text-white text-[9px] font-bold leading-none">+{o.modifier}</span>
      ) : null}
    </span>
  );
};

// One scene container (a person or an inanimate holder): picture left,
// badges of the objects inside. Selectable things ring indigo; the badges
// of what a container HOLDS are slate — they can be read, not chosen.
const B2ContainerRow: React.FC<{
  c: any; selected: boolean; disabled: boolean; highlighted: boolean; targetHighlighted?: boolean;
  highlightedObjectIds?: string[]; tileObjects?: boolean;
  onTap: () => void; onInspect: () => void; onInspectObject: (id: string) => void;
}> = ({ c, selected, disabled, highlighted, targetHighlighted, highlightedObjectIds, tileObjects, onTap, onInspect, onInspectObject }) => {
  const lp = useLongPress(disabled ? () => {} : onTap, onInspect);
  const hlIds = highlightedObjectIds || [];
  const rowTone = selected
    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 shadow-lg'
    : highlighted
      ? targetHighlighted ? 'bg-indigo-50/80 text-slate-900 border-indigo-500 ring-2 ring-indigo-500/50 dark:bg-indigo-950/40 dark:text-white' : 'bg-indigo-50/50 text-slate-900 border-indigo-400 dark:bg-indigo-950/20 dark:text-white'
      : 'bg-white dark:bg-slate-900 text-slate-800 border-indigo-200 dark:border-indigo-800';
  return (
    <div
      {...lp}
      data-container-id={c.id}
      data-selected={selected ? 'true' : 'false'}
      data-frc-highlight={highlighted ? 'true' : 'false'}
      data-frc-target={targetHighlighted ? 'true' : 'false'}
      className={`flex items-center gap-3 p-3 rounded-xl border-2 text-left transition-all w-full ${rowTone} ${disabled && !highlighted && !selected ? 'opacity-50' : 'cursor-pointer active:scale-[0.99]'}`}
    >
      {thumbUrl(c.picture)
        ? <img src={thumbUrl(c.picture)!} alt="" className="w-14 h-14 rounded-lg object-cover shrink-0" draggable={false} />
        : c.kind === 'container' && <span className={`w-14 h-14 rounded-lg flex items-center justify-center shrink-0 ${selected ? 'bg-slate-700 dark:bg-slate-200' : 'bg-slate-100 dark:bg-slate-800'}`}><Archive className={`w-7 h-7 ${selected ? 'text-white dark:text-slate-900' : 'text-slate-400'}`} /></span>}
      <div className="min-w-0 flex-1">
        <p className={`text-sm font-semibold truncate ${selected ? 'text-white dark:text-slate-900' : 'text-slate-800 dark:text-slate-100'}`}>{c.name}</p>
        {c.objects && c.objects.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-1.5">
            {c.objects.map((o: any) => (
              <B2Badge key={o.id} o={o} selectable={false} selected={false} disabled={disabled}
                tile={tileObjects}
                highlighted={hlIds.includes(o.id)}
                onTap={() => {}} onInspect={() => onInspectObject(o.id)} />
            ))}
          </div>
        )}
        {c.kind === 'container' && (!c.objects || c.objects.length === 0) && (
          <p className={`text-[10px] italic mt-1 ${selected ? 'text-slate-200 dark:text-slate-700' : 'text-slate-400'}`}>nothing on it right now</p>
        )}
      </div>
      <span className={`text-[9px] uppercase tracking-wider shrink-0 ${selected ? 'text-slate-200 dark:text-slate-700' : 'text-slate-400'}`}>{c.kind === 'character' ? 'person' : 'container'}</span>
    </div>
  );
};

// The beta-2 move scene: vertical container list + Lek as a fixed footer
// item — same look as a list row, but pinned to the bottom of the screen.
const B2Scene: React.FC<{
  move: any; getHandler: (name: string) => (...args: any[]) => void;
  disabled?: boolean; frcHighlight?: any; tileObjects?: boolean;
}> = ({ move, getHandler, disabled, frcHighlight, tileObjects }) => {
  const targetId = frcHighlight ? frcHighlight.containerId : null;
  const useCtnId = frcHighlight ? frcHighlight.useContainerId : null;
  const hlIds = frcHighlight ? [...new Set([frcHighlight.objectId, frcHighlight.targetObjectId, ...(frcHighlight.moveObjectIds || [])].filter(Boolean))] : [];
  const footerHighlighted = !!(frcHighlight && (targetId === 'char_lek' || useCtnId === 'char_lek'));
  return (
    <>
      <div className="space-y-2 pb-28">
        {move.containers.map((c: any) => (
          <B2ContainerRow key={c.id} c={c} disabled={!!disabled} tileObjects={tileObjects}
            selected={move.selectedScene === c.id}
            highlighted={targetId === c.id || useCtnId === c.id}
            targetHighlighted={targetId === c.id}
            highlightedObjectIds={hlIds}
            onTap={() => getHandler('onSelectSceneCard')(c.id)}
            onInspect={() => getHandler('onLevelExpandCard')(c.id)}
            onInspectObject={(id) => getHandler('onLevelExpandCard')(id)} />
        ))}
      </div>
      <div data-container-id="char_lek" data-selected={move.selectedItem ? 'true' : 'false'} data-frc-highlight={footerHighlighted ? 'true' : 'false'}
        className={`fixed bottom-0 left-0 right-0 z-30 border-t-2 shadow-[0_-4px_16px_rgba(0,0,0,0.12)] ${footerHighlighted ? 'bg-indigo-50 border-indigo-500 dark:bg-indigo-950/60' : 'bg-white dark:bg-slate-900 border-indigo-200 dark:border-indigo-800'}`}>
        <div className="max-w-2xl mx-auto p-3 flex items-center gap-3">
          {thumbUrl(move.footer.picture) && <img src={thumbUrl(move.footer.picture)!} alt="" className="w-14 h-14 rounded-lg object-cover shrink-0" draggable={false} />}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{move.footer.name}</p>
            <div className={`flex flex-wrap ${tileObjects ? 'gap-1.5' : 'gap-1'} mt-1.5`}>
              {move.footer.objects.length === 0 && !(Array.isArray(move.footer.powerUps) && move.footer.powerUps.some((x: any) => x.count > 0)) && <span className="text-[10px] italic text-slate-400">pockets empty</span>}
              {move.footer.objects.map((o: any) => (
                <B2Badge key={o.id} o={o} selectable selected={move.selectedItem === o.id} disabled={!!disabled} tile={tileObjects}
                  highlighted={hlIds.includes(o.id)}
                  onTap={() => getHandler('onSelectInventoryCard')(o.id)}
                  onInspect={() => getHandler('onLevelExpandCard')(o.id)} />
              ))}
              {/* Beta 3: owned power-ups shown in Lek's inventory, grayed out and non-selectable. */}
              {Array.isArray(move.footer.powerUps) && move.footer.powerUps.filter((pu: any) => (pu.count || 0) > 0).map((pu: any) => (
                <span
                  key={pu.id}
                  data-testid={`inventory-powerup-${pu.id}`}
                  data-powerup-inventory="true"
                  data-powerup-count={pu.count}
                  aria-disabled="true"
                  title={`${pu.name} — power-up: usable from the action drawer, not selectable for actions`}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800 pl-1.5 pr-1.5 py-0.5 text-[10px] text-slate-400 dark:text-slate-500 opacity-55 grayscale cursor-not-allowed select-none"
                >
                  <span className="max-w-[7rem] truncate">{pu.name}</span>
                  <span className="text-[9px] font-semibold leading-none">+1</span>
                </span>
              ))}
            </div>
          </div>
          <span className="text-[9px] uppercase tracking-wider text-slate-400 shrink-0">lek</span>
        </div>
      </div>
    </>
  );
};

// The beta-2 stance drawer: slides from the right when a pair is selected.
// Tapping outside (or the system back button) deselects and closes.
// Median-modifier anatomy: two factor rows (container penalty, phase penalty)
// and the median modifier at the bottom. Positive = green circle with an
// explicit +, negative = red circle with an explicit −.
const B2BreakdownChip: React.FC<{ value: number }> = ({ value }) => {
  if (value > 0) return <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-emerald-500 text-white text-[11px] font-bold leading-none">+{value}</span>;
  if (value < 0) return <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-red-500 text-white text-[11px] font-bold leading-none">−{Math.abs(value)}</span>;
  return <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-400 text-[11px] font-bold leading-none">0</span>;
};

const B2ModifierTable: React.FC<{ breakdown: any }> = ({ breakdown }) => {
  const rows = [
    { label: 'container penalty', value: breakdown.container },
    { label: 'phase penalty', value: breakdown.phase },
  ];
  return (
    <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-700" data-testid="median-modifier-table">
      {rows.map((r) => (
        <div key={r.label} data-testid={`modifier-row-${r.label.startsWith('container') ? 'container' : 'phase'}`} className="flex items-center gap-2 py-1">
          <span className="w-7 flex justify-end shrink-0"><B2BreakdownChip value={r.value} /></span>
          <span className="text-xs text-slate-500 dark:text-slate-400">{r.label}</span>
        </div>
      ))}
      <div className="flex items-center gap-2 py-1.5 mt-1 border-t border-dashed border-slate-200 dark:border-slate-700">
        <span className="w-7 flex justify-end shrink-0"><B2BreakdownChip value={breakdown.median} /></span>
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">median modifier</span>
      </div>
    </div>
  );
};

const B2ChoicesDrawer: React.FC<{
  choices: any; getHandler: (name: string) => (...args: any[]) => void;
}> = ({ choices, getHandler }) => {
  // Slide-in on mount (2026-12-08 user report: the drawer "opens jerkily").
  // A light scrim keeps the scene readable behind it so the tap-outside-to-
  // close affordance is visible.
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    const r = requestAnimationFrame(() => setOpen(true));
    return () => cancelAnimationFrame(r);
  }, []);
  return (
    <div className="fixed inset-0 z-50">
      <div className={`absolute inset-0 bg-black/30 transition-opacity duration-200 ${open ? 'opacity-100' : 'opacity-0'}`} onClick={getHandler('onLevelBackToMove')} />
      <div className={`absolute inset-y-0 right-0 w-80 max-w-[85vw] bg-white dark:bg-slate-900 shadow-2xl flex flex-col p-4 overflow-y-auto transform transition-transform duration-200 ease-out ${open ? 'translate-x-0' : 'translate-x-full'}`}>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Lek, with <b className="text-slate-800 dark:text-slate-100">{choices.itemName}</b>{' '}
          {choices.sceneKind === 'character' ? <>to <b className="text-slate-800 dark:text-slate-100">{choices.sceneName}</b></> : <>toward <b className="text-slate-800 dark:text-slate-100">{choices.sceneName}</b></>}:
        </p>
        <div className="mt-3 space-y-2 flex-1">
          {choices.options.map((o: any, i: number) => {
            const pu = o.powerUp || { name: 'power-up', count: 0, difficulty: o.difficulty, label: 'power-up' };
            const canUse = (pu.count || 0) > 0;
            return (
              <div key={i} className="flex items-stretch gap-1.5">
                <button onClick={() => getHandler('onLevelChooseAction')(i)}
                  data-testid={`stance-button-${i}`}
                  className="flex-1 min-w-0 text-left bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-3 hover:border-indigo-500 transition-colors">
                  <span className="flex items-center justify-between gap-1.5">
                    <span className="text-sm text-slate-800 dark:text-slate-100">{o.label}</span>
                    {o.chance != null ? (
                      <span data-testid={`chance-badge-${i}`} title="chances — higher is easier" className="shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300">{o.chance}</span>
                    ) : o.difficulty != null && (
                      <span className="shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300" title="difficulty — lower is easier">{o.difficulty}</span>
                    )}
                  </span>
                  <span className="block text-xs italic text-slate-400 mt-1">— {o.stance}</span>
                </button>
                <button
                  onClick={() => getHandler('onLevelChooseAction')(i, true)}
                  disabled={!canUse}
                  data-testid={`powerup-button-${i}`}
                  title={o.chance != null
                    ? (canUse ? `Use 1 ${pu.name} (+1 bonus: chances increase by 1)` : `No ${pu.name} left — win a quest to earn more`)
                    : (canUse ? `Use 1 ${pu.name} (+1 bonus: difficulty drops by 1)` : `No ${pu.name} left — win a quest to earn more`)}
                  className="shrink-0 w-24 text-center rounded-xl border p-2 transition-colors flex flex-col items-center justify-center gap-0.5 enabled:bg-amber-50 enabled:border-amber-300 enabled:text-amber-900 enabled:hover:border-amber-500 dark:enabled:bg-amber-950/40 dark:enabled:border-amber-700 dark:enabled:text-amber-200 disabled:bg-slate-100 disabled:border-slate-200 disabled:text-slate-400 dark:disabled:bg-slate-800 dark:disabled:border-slate-700 dark:disabled:text-slate-500 disabled:opacity-60 disabled:cursor-not-allowed">
                  <span className="text-[11px] font-bold leading-tight">{canUse ? pu.label : pu.name}</span>
                  {o.chance != null ? (
                    <span data-testid={`powerup-effect-${i}`} className="text-[10px] font-semibold leading-tight">+1 chance{pu.chance != null ? ` (${pu.chance})` : ''}</span>
                  ) : (
                    <span className="text-[10px] font-semibold leading-tight">−1 diff{pu.difficulty != null ? ` (${pu.difficulty})` : ''}</span>
                  )}
                </button>
              </div>
            );
          })}
        </div>
        {choices.breakdown && <B2ModifierTable breakdown={choices.breakdown} />}
        <p className="text-[11px] text-slate-400 mt-3">tap outside to choose a different pair</p>
      </div>
    </div>
  );
};

const LevelScreen: React.FC<{
  level: any; getHandler: (name: string) => (...args: any[]) => void;
  currentCard: any; showingAnswer: boolean; schedulePreview: any; quizCardDueDate: any; currentActTag: string | null;
  b4TagChips?: any;
  onSpeakThai: (text: string) => void;
}> = ({ level, getHandler, currentCard, showingAnswer, schedulePreview, quizCardDueDate, currentActTag, b4TagChips, onSpeakThai }) => {
  if (!level || level.phase === 'missing') {
    return <div className="max-w-md mx-auto text-center p-8 text-slate-500">The night ledger failed to load. Check your connection and retry.</div>;
  }
  const btn = 'w-full py-3 mt-4 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-xl transition-colors flex items-center justify-center gap-2';
  const secLabel = 'text-xs uppercase tracking-wider text-slate-400 mb-1';
  const isB2 = level.beta2 === true;

  return (
    <div className="max-w-2xl mx-auto">
      {level.phase === 'narrator' && level.line && (
        <>
          <LevelLineCard name={level.speakerName} picture={level.speakerPicture} line={level.line} placePicture={level.placePicture} />
          <p className="text-right text-xs text-slate-400 mt-1">{level.lineIndex + 1} / {level.lineTotal}</p>
          <button onClick={getHandler('onLevelNextLine')} className={btn}>Next <ChevronRight className="w-5 h-5" /></button>
        </>
      )}

      {level.phase === 'charTurn' && level.turn && (
        <>
          {level.beta4 && level.turn.b4Beats && level.turn.b4Beats.length > 0
            ? <B4BeatsBlock beats={level.turn.b4Beats} placePicture={level.placePicture} />
            : <LevelLineCard name={level.turn.speakerName} picture={level.turn.speakerPicture} line={level.turn} placePicture={level.placePicture} />}
          {level.turn.thai && (
            <div className="mt-2 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl p-3 text-sm text-amber-900 dark:text-amber-200">{level.turn.thai}</div>
          )}
          {/* 2026-12-13 user report: no mechanical chips under her dialogue
              in BETA-2 — her action shows IN the scene as the same indigo
              highlight as Lek's selection (p.frcHighlight). Beta 1 keeps the
              chips: it has no scene behind the dialogue to highlight. */}
          {!isB2 && (
            <div className="flex flex-wrap gap-2 mt-3">
              <span className="text-xs bg-slate-200 dark:bg-slate-800 rounded-lg px-2 py-1 text-slate-600 dark:text-slate-300">target <b className="text-slate-900 dark:text-white">{level.turn.targetName}</b></span>
              <span className="text-xs bg-slate-200 dark:bg-slate-800 rounded-lg px-2 py-1 text-slate-600 dark:text-slate-300">uses <b className="text-slate-900 dark:text-white">{level.turn.usesName}</b></span>
              <span className="text-xs bg-slate-200 dark:bg-slate-800 rounded-lg px-2 py-1 text-slate-600 dark:text-slate-300">situation <b className="text-amber-700 dark:text-amber-400">{level.turn.tagName}</b></span>
            </div>
          )}
          <button onClick={getHandler('onLevelCharTurnDone')} className={btn}>{level.turn.speakerName ? level.turn.speakerName + ' acts' : 'She acts'} — continue <ChevronRight className="w-5 h-5" /></button>
          {isB2 && level.move && (
            <div className="opacity-90 mt-3">
              <B2Scene move={level.move} getHandler={getHandler} disabled frcHighlight={level.frcHighlight} tileObjects={!!level.beta4} />
            </div>
          )}
        </>
      )}

      {level.phase === 'quiz' && (
        <>
          <div className="text-center mb-3"><p className="text-xs text-blue-600 dark:text-blue-400 uppercase tracking-wider">Vocab Review</p></div>
          <QuizCard currentCard={currentCard} showingAnswer={showingAnswer} schedulePreview={schedulePreview}
            currentActTag={level.beta4 ? null : currentActTag} b4TagChips={level.beta4 ? b4TagChips : null} quizCardDueDate={quizCardDueDate}
            onShowAnswer={getHandler('onShowAnswer')} onRateCard={(id: string, q: number) => getHandler('onLevelRateCard')(id, q)}
            onSpeakThai={onSpeakThai} onSpeakCard={getHandler('onSpeakCard')} />
        </>
      )}

      {level.phase === 'result' && level.result && (
        <>
          {level.beta4 && level.result.b4Beats && level.result.b4Beats.length > 0
            ? <B4BeatsBlock beats={level.result.b4Beats} placePicture={level.placePicture} />
            : <LevelLineCard name={level.result.speakerName} picture={level.result.speakerPicture} line={{ dialogue: level.result.line }} placePicture={level.placePicture} />}
          {level.result.bubble && <div className="mt-3 bg-emerald-950/40 border border-emerald-800 rounded-xl p-3 text-sm text-emerald-200">{level.result.bubble}</div>}
          {level.result.powerUpAward && (
            <div data-testid="powerup-award" className="mt-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-xl p-3 text-sm font-semibold text-amber-900 dark:text-amber-100">
              Power-up prize: {level.result.powerUpAward.label}
            </div>
          )}
          {isB2 ? (
            <button onClick={getHandler('onLevelResultDone')} data-testid="result-continue" className={btn}>
              {level.result.resultSource === 'frc' ? "continue to Lek's turn" : `continue to ${level.frcName}'s turn`} <ChevronRight className="w-5 h-5" />
            </button>
          ) : (
            <button onClick={getHandler('onLevelResultDone')} className={btn}>{level.result.won ? 'See what comes next' : 'Your move'} <ChevronRight className="w-5 h-5" /></button>
          )}
          {isB2 && level.move && (
            <div className="opacity-90 mt-3">
              <B2Scene move={level.move} getHandler={getHandler} disabled frcHighlight={level.frcHighlight} tileObjects={!!level.beta4} />
            </div>
          )}
        </>
      )}

      {level.phase === 'playerMove' && level.move && level.move.beta2 && (
        <>
          {level.quest && <B2QuestLog quest={level.quest} />}
          {level.placePicture && imgUrl(level.placePicture) && (
            <div className="w-full h-44 md:h-56 overflow-hidden rounded-xl mb-3 relative">
              <img src={imgUrl(level.placePicture)!} alt="" className="w-full h-full object-cover" />
              {level.placeName && <span className="absolute bottom-2 left-2 text-xs bg-black/60 text-white px-2 py-1 rounded-md">{level.placeName}</span>}
            </div>
          )}
          <p className={secLabel}>The scene — tap a person or container, hold to inspect</p>
          <B2Scene move={level.move} getHandler={getHandler} tileObjects={!!level.beta4} />
        </>
      )}

      {level.phase === 'playerMove' && level.move && !level.move.beta2 && (
        <>
          {level.quest && <QuestLogCard quest={level.quest} />}
          {level.placePicture && imgUrl(level.placePicture) && (
            <div className="w-full h-44 md:h-56 overflow-hidden rounded-xl mb-3 relative">
              <img src={imgUrl(level.placePicture)!} alt="" className="w-full h-full object-cover" />
              {level.placeName && <span className="absolute bottom-2 left-2 text-xs bg-black/60 text-white px-2 py-1 rounded-md">{level.placeName}</span>}
            </div>
          )}
          <p className={secLabel}>The scene — tap to select, hold to inspect</p>
          <div className="grid grid-cols-3 gap-2">
            {level.move.sceneCards.map((c: any) => (
              <LongPressCard key={c.id} kind={c.kind} name={c.name} picture={c.picture}
                selected={level.move.selectedScene === c.id}
                onTap={() => getHandler('onSelectSceneCard')(c.id)}
                onLongPress={() => getHandler('onLevelExpandCard')(c.id)} />
            ))}
          </div>
          <p className={`${secLabel} mt-4`}>Lek's pockets</p>
          <div className="grid grid-cols-3 gap-2">
            {level.move.inventoryCards.length === 0 && <p className="text-xs text-slate-400 col-span-3">empty</p>}
            {level.move.inventoryCards.map((c: any) => (
              <LongPressCard key={c.id} kind={c.kind} name={c.name} picture={c.picture}
                selected={level.move.selectedItem === c.id}
                onTap={() => getHandler('onSelectInventoryCard')(c.id)}
                onLongPress={() => getHandler('onLevelExpandCard')(c.id)} />
            ))}
          </div>
          <button onClick={getHandler('onLevelEnterChoices')} disabled={!level.move.canChoose} className={`${btn} disabled:opacity-40`}>Choose an action <ChevronRight className="w-5 h-5" /></button>
          <button onClick={getHandler('onLevelWait')} className="w-full mt-2 py-2 text-slate-500 dark:text-slate-400 text-sm hover:text-slate-700 dark:hover:text-slate-200 transition-colors">Let the night move on — wait</button>
        </>
      )}

      {level.phase === 'choices' && level.choices && isB2 && (
        <>
          {level.move && <div className="mt-3"><B2Scene move={level.move} getHandler={getHandler} disabled frcHighlight={level.frcHighlight} tileObjects={!!level.beta4} /></div>}
          <B2ChoicesDrawer choices={level.choices} getHandler={getHandler} />
        </>
      )}

      {level.phase === 'choices' && level.choices && !isB2 && (
        <>
          <p className="text-sm text-slate-500 dark:text-slate-400 text-center">
            Lek, with <b className="text-slate-800 dark:text-slate-100">{level.choices.itemName}</b>{' '}
            {level.choices.sceneKind === 'character' ? <>to <b className="text-slate-800 dark:text-slate-100">{level.choices.sceneName}</b></> : <>toward <b className="text-slate-800 dark:text-slate-100">{level.choices.sceneName}</b></>}:
          </p>
          {level.choices.options.map((o: any, i: number) => (
            <button key={i} onClick={() => getHandler('onLevelChooseAction')(i)}
              className="w-full text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-4 mt-3 hover:border-amber-500 transition-colors">
              <span className="text-slate-800 dark:text-slate-100">{o.label}</span>
              <span className="block text-xs italic text-slate-400 mt-1">— {o.stance}</span>
            </button>
          ))}
          <button onClick={getHandler('onLevelBackToMove')} className="w-full mt-4 py-2 text-slate-500 text-sm">Back</button>
        </>
      )}

      {level.phase === 'won' && level.won && (
        <div className="text-center mt-6">
          {level.won.reward?.picture && <img src={imgUrl(level.won.reward.picture)!} alt="" className="w-32 h-32 rounded-2xl mx-auto border-2 border-amber-500" />}
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white mt-4">{level.won.headline || 'The story moves on.'}</h2>
          <p className="text-slate-600 dark:text-slate-400 mt-2 text-sm">{level.won.line || (level.won.reward ? `Lek has ${level.won.reward.name} — it stays in his pocket into whatever story comes next.` : 'Lek keeps what the night gave him.')}</p>
          {isB2 && level.won.powerUpAward && (
            <div className="mt-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-xl p-3 text-sm font-semibold text-amber-900 dark:text-amber-100">
              Power-up prize: {level.won.powerUpAward.label}
            </div>
          )}
          {isB2 ? (
            <p className="text-xs text-slate-400 mt-3">Lek's power-ups: {level.won.powerUps && level.won.powerUps.some((x: any) => x.count > 0) ? level.won.powerUps.filter((x: any) => x.count > 0).map((x: any) => x.label).join(', ') : 'none yet'}</p>
          ) : (
            <p className="text-xs text-slate-400 mt-3">In Lek's pockets: {level.won.inventory.join(', ')}</p>
          )}
          {level.won.stances && level.won.stances.length > 0 && (
            <p className="text-xs italic text-slate-500 dark:text-slate-400 mt-1.5">
              Tonight Lek chose: {level.won.stances.map((s: any) => `${s.name} ×${s.count}`).join(', ')}.
            </p>
          )}
          <button onClick={getHandler('onLevelLeave')} className={btn}>Back to Pak Soi</button>
        </div>
      )}

      {level.expanded && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-6" onClick={getHandler('onLevelCollapseCard')}>
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 max-w-sm w-full text-center max-h-[85vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            {imgUrl(level.expanded.picture)
              ? <img src={imgUrl(level.expanded.picture)!} alt="" className="w-36 h-36 rounded-xl mx-auto object-cover" />
              : level.expanded.isContainer && <span className="w-24 h-24 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto"><Archive className="w-12 h-12 text-slate-400" /></span>}
            <h3 className="text-lg font-bold text-amber-700 dark:text-amber-400 mt-3">{level.expanded.name}</h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">{level.expanded.description}</p>
            {level.expanded.readings && (
              <div className="mt-4 text-left space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Two ways of seeing it</p>
                {[level.expanded.readings.lek, level.expanded.readings.frc].map((r: any, i: number) => (
                  <p key={i} className="text-xs italic text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-800 rounded-lg p-2.5">
                    <b className="not-italic text-amber-700 dark:text-amber-400">{r.who}:</b> {r.text}
                  </p>
                ))}
              </div>
            )}
            {level.expanded.inventory && level.expanded.inventory.length > 0 && (
              <div className="mt-4">
                <p className="text-xs uppercase tracking-wide text-slate-400">Carrying / wearing</p>
                {level.expanded.hiddenCount > 0 && (
                  <p className="text-[11px] italic text-slate-400 mt-1">something else is in here — its moment hasn't come</p>
                )}
                <div className="grid grid-cols-3 gap-2 mt-2">
                  {level.expanded.inventory.map((it: any) => (
                    <button key={it.id} onClick={() => getHandler('onLevelExpandItem')(it.id)}
                      onContextMenu={(e) => { e.preventDefault(); getHandler('onLevelExpandItem')(it.id); }}
                      className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-2 hover:border-amber-500 transition-colors">
                      {imgUrl(it.picture) && <img src={imgUrl(it.picture)!} alt="" className="w-14 h-14 rounded-lg mx-auto object-cover" />}
                      <span className="block text-[11px] text-slate-600 dark:text-slate-300 mt-1 leading-tight">{it.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <p className="text-xs text-slate-400 mt-3">tap an item to inspect it · tap outside to dismiss</p>
          </div>
        </div>
      )}

      {level.expandedItem && (
        <div className="fixed inset-0 bg-black/80 z-[60] flex items-center justify-center p-6" onClick={getHandler('onLevelCollapseItem')}>
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 max-w-sm w-full text-center" onClick={(e) => e.stopPropagation()}>
            {imgUrl(level.expandedItem.picture) && <img src={imgUrl(level.expandedItem.picture)!} alt="" className="w-32 h-32 rounded-xl mx-auto object-cover" />}
            <h3 className="text-lg font-bold text-amber-700 dark:text-amber-400 mt-3">{level.expandedItem.name}</h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">{level.expandedItem.description}</p>
            <p className="text-xs text-slate-400 mt-3">tap outside to go back</p>
          </div>
        </div>
      )}
    </div>
  );
};

export const View: React.FC<ViewProps> = (props) => {
  // Wrap in try/catch to prevent crashes
  try {
    return <ViewInner {...props} />;
  } catch (e: any) {
    return (
      <div className="min-h-screen touch-manipulation bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-4">
        <div className="bg-white dark:bg-slate-800 rounded-2xl p-6 max-w-md text-center">
          <div className="text-4xl mb-4">⚠️</div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-2">Something went wrong</h2>
          <p className="text-slate-600 dark:text-slate-400 text-sm mb-4">{e?.message || 'Unknown error'}</p>
          <button onClick={() => window.location.reload()} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors">Reload</button>
        </div>
      </div>
    );
  }
};

const ViewInner: React.FC<ViewProps> = (props) => {
  const showGearIcon = props.showGearIcon ?? true;
  const isSettingsOpen = props.isSettingsOpen ?? false;
  const showResetConfirm = props.showResetConfirm ?? false;
  const showDateshift = props.showDateshift ?? false;
  const dateshift = props.dateshift ?? 0;
  const doneCount = props.doneCount ?? 0;
  const dueCount = props.dueCount ?? 0;
  const newCount = props.newCount ?? 0;
  const leftCount = props.leftCount ?? 0;
  const episodesUnplayed = props.episodesUnplayed ?? 0;
  const currentView = props.currentView ?? 'welcome';
  const currentCard = props.currentCard ?? null;
  const currentLine = props.currentLine ?? null;
  const currentCharacter = props.currentCharacter ?? null;
  const currentPlace = props.currentPlace ?? null;
  const currentAct = props.currentAct ?? null;
  const isNarrator = props.isNarrator ?? false;
  const showingAnswer = props.showingAnswer ?? false;
  const schedulePreview = props.schedulePreview ?? null;
  const showVocabReview = props.showVocabReview ?? false;
  const currentDecision = props.currentDecision ?? null;
  const actPhase = props.actPhase ?? 'lines_before';
  const attributeScores = props.attributeScores ?? {};
  const attributes = props.attributes ?? {};
  const getHandler = props.getHandler;
  const toast = props.toast ?? null;

  const onSpeakThai = (text: string) => {
    speakThai(text);
  };

  // pb-14 clears the fixed Lek footer during beta-2 levels so in-flow buttons
  // (e.g. "Note acts — continue") are never stranded behind it (2026-12-08
  // user report: the button rendered underneath the footer and was untappable).
  const hasFooter = Object.keys(attributes).length > 0 || currentView === 'level';
  const outcomePassed = props.outcomePassed;
  const outcomeDelta = props.outcomeDelta;
  const outcomeAttribute = props.outcomeAttribute;

  return (
    <div className={`min-h-screen touch-manipulation bg-slate-100 dark:bg-slate-950 ${hasFooter ? 'pb-14' : ''}`}>
      <Header showGearIcon={showGearIcon} showNextScenario={currentView === 'episode'}
        doneCount={doneCount} dueCount={dueCount} newCount={newCount}
        leftCount={leftCount} episodesUnplayed={episodesUnplayed} dateshift={dateshift} showDateshift={showDateshift}
        turnIndicator={props.level && props.level.whoseTurn ? (props.level.whoseTurn === 'frc' ? (props.level.frcName ? `${props.level.frcName}'s move` : 'Their move') : "Lek's move") : null}
        onTapGear={getHandler('onTapGear')} onTapNextScenario={getHandler('onTapNextScenario')}
        onTapHome={currentView === 'level' ? getHandler('onLevelHome') : null} />

      {toast && <ToastNotification toast={toast} onClear={() => getHandler('onClearToast')()} />}

      <main className="pt-16 p-4">
        {currentView === 'welcome' && (
          <div className="max-w-md mx-auto mt-8 text-center">
            <div className="p-6 bg-white dark:bg-slate-900 rounded-2xl shadow-lg">
              {props.debugMessage && <div className="mb-4 p-2 bg-green-900/50 rounded text-xs text-green-300 font-mono">{props.debugMessage}</div>}
              <div className="w-full h-52 overflow-hidden rounded-xl mb-4">
                <CachedImage src={`${CMS_BASE}/img/welcome.jpg`} alt="Pak Soi at night" />
              </div>
              <h2 className="text-2xl font-bold text-slate-900 dark:text-white mb-4">Lek II — Pak Soi</h2>
              <p className="text-slate-600 dark:text-slate-400 mb-6">A copy-shop clerk, a laundromat that never sleeps, and a soi where everything is sent somewhere. Review Thai as the week turns.</p>
              {/* 2026-12-13 user report: an unexplained line-art monument SVG
                  sat here since v1 — removed; the mural welcome art stays. */}
              <div className="grid grid-cols-2 gap-3 mb-3">
                <button onClick={getHandler('onStartBeta3Episode')} className="px-4 py-3 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-xl transition-colors">Beta 3<span className="block text-xs font-normal opacity-80 mt-1">chances — quiz before result</span></button>
                <button onClick={getHandler('onStartBeta4Episode')} data-testid="welcome-beta4-button" className="px-4 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-xl transition-colors">Beta 4<span className="block text-xs font-normal opacity-80 mt-1">call stack — non-location tags</span></button>
              </div>
              <p className="text-xs text-slate-500 mb-2">Progress syncs both ways — a card reviewed in Beta 3 or Beta 4 is scheduled correctly in the other.</p>
              <p className="text-sm text-slate-500 mt-2">{leftCount} cards ready to learn</p>
            </div>
          </div>
        )}

        {currentView === 'level' && (
          <LevelScreen level={props.level} getHandler={getHandler}
            currentCard={currentCard} showingAnswer={showingAnswer} schedulePreview={schedulePreview}
            quizCardDueDate={props.quizCardDueDate || null} currentActTag={props.currentActTag || null}
            b4TagChips={props.level?.b4TagChips || null}
            onSpeakThai={onSpeakThai} />
        )}

        {currentView === 'episode' && !currentAct && (
          <div className="max-w-md mx-auto mt-8 text-center">
            <div className="p-8 bg-white dark:bg-slate-900 rounded-2xl">
              <div className="w-24 h-24 mx-auto mb-4 rounded-full overflow-hidden border-2 border-amber-500/60 animate-pulse">
                <CachedImage src={imgUrl('/img/thumbs/narrator.jpg')!} alt="The narrator" />
              </div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-2">Loading Episode...</h2>
              <p className="text-slate-600 dark:text-slate-400 text-sm">Episode data is being loaded. Please wait a moment.</p>
              <button onClick={getHandler('onStartEpisode')} className="mt-4 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg transition-colors">Retry</button>
            </div>
          </div>
        )}

        {currentView === 'episode' && (
          <div className="max-w-md mx-auto">
            {(actPhase === 'lines_before' || actPhase === 'lines_after') && (
              <>
                {currentLine ? (
                  <LineCard line={currentLine} character={currentCharacter} place={currentPlace} isNarrator={isNarrator} />
                ) : <div className="text-center p-4 text-slate-500">No line to display</div>}
                <button onClick={getHandler('onTapNextLine')} className="w-full py-3 mt-4 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-xl transition-colors flex items-center justify-center gap-2">Next <ChevronRight className="w-5 h-5" /></button>
              </>
            )}

            {showVocabReview && (
              <>
                <div className="text-center mb-3"><p className="text-xs text-blue-600 dark:text-blue-400 uppercase tracking-wider">Vocab Review</p></div>
                <QuizCard currentCard={currentCard} showingAnswer={showingAnswer} schedulePreview={schedulePreview}
                  currentActTag={props.currentActTag || null} quizCardDueDate={props.quizCardDueDate || null}
                  onShowAnswer={getHandler('onShowAnswer')} onRateCard={(id, q) => getHandler('onRateCard')(id, q)}
                  onSpeakThai={onSpeakThai} onSpeakCard={getHandler('onSpeakCard')} />
                {!showingAnswer && currentCard && (
                  <button onClick={getHandler('onVocabReviewDone')} className="w-full mt-4 py-2 text-slate-500 hover:text-slate-700 dark:text-slate-300 text-sm transition-colors">Skip to Next (no new/due cards)</button>
                )}
                {showingAnswer && (
                  <button onClick={getHandler('onVocabReviewDone')} className="w-full mt-4 py-3 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-900 dark:text-white rounded-xl transition-colors">Continue Story</button>
                )}
              </>
            )}

            {actPhase === 'choice' && currentDecision && (
              <ChoiceCard decision={currentDecision} attributes={attributes} onTapChoice={(i) => getHandler('onTapChoice')(i)} />
            )}

            {actPhase === 'outcome' && currentLine && (
              <>
                {outcomePassed !== undefined && (
                  <div className={`w-full max-w-md mx-auto mb-4 p-4 rounded-xl text-center ${outcomePassed ? 'bg-green-100 dark:bg-green-900/30 border border-green-300 dark:border-green-700' : 'bg-red-100 dark:bg-red-900/30 border border-red-300 dark:border-red-700'}`}>
                    <p className={`text-lg font-bold ${outcomePassed ? 'text-green-700 dark:text-green-300' : 'text-red-700 dark:text-red-300'}`}>{outcomePassed ? '✓ Success!' : '✗ Failed'}</p>
                    {outcomeAttribute && <p className={`text-sm mt-1 ${outcomePassed ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>{(attributes[outcomeAttribute]?.name || outcomeAttribute).replace('attribute_', '')}: <span className="font-bold ml-1">{outcomeDelta && outcomeDelta > 0 ? '+' : ''}{outcomeDelta || 0}</span></p>}
                  </div>
                )}
                <LineCard line={currentLine} character={null} place={null} isNarrator={true} />
                <button onClick={getHandler('onOutcomeDone')} className="w-full py-3 mt-4 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-xl transition-colors flex items-center justify-center gap-2">Continue <ChevronRight className="w-5 h-5" /></button>
              </>
            )}
          </div>
        )}

        {currentView === 'quiz' && (
          <QuizCard currentCard={currentCard} showingAnswer={showingAnswer} schedulePreview={schedulePreview}
            currentActTag={props.currentActTag || null} quizCardDueDate={props.quizCardDueDate || null}
            onShowAnswer={getHandler('onShowAnswer')} onRateCard={(id, q) => getHandler('onRateCard')(id, q)}
            onSpeakThai={onSpeakThai} onSpeakCard={getHandler('onSpeakCard')} />
        )}
      </main>

      <Footer attributeScores={attributeScores} attributes={attributes} />

      {showResetConfirm && (
        <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 border border-red-600 rounded-2xl p-6 max-w-sm w-full shadow-2xl">
            <div className="flex items-start gap-3 mb-4">
              <AlertTriangle className="w-6 h-6 text-red-600 dark:text-red-400 flex-shrink-0 mt-0.5" />
              <div>
                <h3 className="text-slate-900 dark:text-white font-semibold text-lg mb-1">Reset All Progress?</h3>
                <p className="text-sm text-slate-600 dark:text-slate-400">This will clear all your card statistics, again queue, and learning progress. Your card content will remain. This cannot be undone.</p>
              </div>
            </div>
            <div className="flex gap-3 justify-end">
              <button onClick={getHandler('onCancelReset')} className="px-4 py-2 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-900 dark:text-white rounded-lg transition-colors">Cancel</button>
              <button onClick={getHandler('onConfirmReset')} className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg transition-colors font-semibold">Reset Everything</button>
            </div>
          </div>
        </div>
      )}

      <SettingsDrawer isOpen={isSettingsOpen} dateshift={dateshift}
        onClose={getHandler('onCloseSettings')} onSwipeDown={getHandler('onSwipeDownSettings')}
        onCheckForUpdates={getHandler('onCheckForUpdates')}
        onExportState={getHandler('onExportState')}
        onImportState={getHandler('onImportState')} onIncrementDateshift={getHandler('onIncrementDateshift')}
        onDecrementDateshift={getHandler('onDecrementDateshift')} onTapResetState={getHandler('onTapResetState')}
        mostOverdueCardInfo={props.mostOverdueCardInfo || null}
        contentBrowser={props.contentBrowser} onOpenContentBrowser={getHandler('onOpenContentBrowser')} onCloseContentBrowser={getHandler('onCloseContentBrowser')}
        nextEpisodeInfo={props.nextEpisodeInfo || null} />
    </div>
  );
};
