import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { mapTool } from '../../client/mapTool';
import { selection, ui, uiScale, viewMode } from '../../client/store';
import type { DebugFlags } from '../../worker/protocol';
import { CompanionBubble } from '../companion/CompanionBubble';
import { Icon } from '../icons';
import { AwayScreen } from '../screens/AwayScreen';
import { CatchUpOverlay } from '../screens/CatchUpOverlay';
import { FoundingScreen } from '../screens/FoundingScreen';
import { BuildTab } from '../tabs/BuildTab';
import { CodexTab } from '../tabs/CodexTab';
import { ContractsTab } from '../tabs/ContractsTab';
import { FinanceTab } from '../tabs/FinanceTab';
import { PeopleTab } from '../tabs/PeopleTab';
import { ResearchTab } from '../tabs/ResearchTab';
import { SettingsTab } from '../tabs/SettingsTab';
import { TradeTab } from '../tabs/TradeTab';
import { AlertsList, alertsOpen } from './Alerts';
import { ErrorBanner } from './ErrorBanner';
import { Compass } from './Compass';
import { ContextPanel } from './ContextPanel';
import { DepthGauge } from './DepthGauge';
import { NewsTicker } from './NewsTicker';
import { MapCanvas } from './MapCanvas';
import { MapFilters } from './MapFilters';
import { SceneMarks } from './SceneMarks';
import { TabRail } from './TabRail';
import { activeTab, TABS, toggleTab, type TabId } from './tabs';
import { leaveTool, ToolBar } from './ToolBar';
import { TopBar } from './TopBar';
import { Tooltip } from './Tooltip';
import { setClock, togglePause } from './ClockControls';
import type { Speed } from '../../worker/protocol';

const TAB_BODY: Record<TabId, () => ComponentChildren> = {
  build: () => <BuildTab />,
  people: () => <PeopleTab />,
  research: () => <ResearchTab />,
  trade: () => <TradeTab />,
  finance: () => <FinanceTab />,
  contracts: () => <ContractsTab />,
  codex: () => <CodexTab />,
  settings: () => <SettingsTab />,
};

const SPEED_KEYS: Record<string, Speed> = { '1': 1, '2': 2, '3': 4, '4': 8 };

const NOT_TEXT = ['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'];

/** A field that takes typed text; a checkbox or radio with focus does not stop the shortcuts. */
function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el instanceof HTMLInputElement) return !NOT_TEXT.includes(el.type);
  return el.isContentEditable || ['TEXTAREA', 'SELECT'].includes(el.tagName);
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A held key repeats: one press, one action.
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      const tab = TABS.find((t) => t.key === e.key.toLowerCase());
      const speed = SPEED_KEYS[e.key];
      if (tab) toggleTab(tab.id);
      else if (e.code === 'Space') {
        // A focused button would also take Space as a click.
        e.preventDefault();
        togglePause();
      } else if (speed) setClock(false, speed);
      else if (e.key === 'Escape') {
        if (mapTool.value) {
          leaveTool();
          return;
        }
        activeTab.value = null;
        alertsOpen.value = false;
        selection.value = null;
      }
    };
    // The browser's menu never opens over the game, except in fields, for copy and paste.
    const onMenu = (e: MouseEvent) => {
      if (!isTyping(e.target)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('contextmenu', onMenu);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('contextmenu', onMenu);
    };
  }, []);
}

function TabPanel() {
  const id = activeTab.value;
  const close = () => (activeTab.value = null);
  if (!id) return null;
  const title = TABS.find((t) => t.id === id)?.label ?? '';
  return (
    <section class="panel card" data-testid="tab-panel" aria-label={title}>
      <header>
        <h2>{title}</h2>
        <button type="button" class="icon-button" aria-label="Close panel" onClick={close}>
          <Icon name="close" />
        </button>
      </header>
      <div class="body">{TAB_BODY[id]()}</div>
    </section>
  );
}

export function Shell({ flags }: { flags: DebugFlags }) {
  useShortcuts();
  const snap = ui.value;
  const tab = TABS.find((t) => t.id === activeTab.value);
  // Until the company exists, the founding screen is all there is over the turning Moon.
  return (
    <div
      class="shell"
      data-testid="app"
      data-panel={tab ? (tab.wide ? 'wide' : 'open') : 'closed'}
      style={{ '--ui-scale': String(uiScale.value) }}
    >
      <MapCanvas flags={flags} />
      {/* The interface scales as one layer; the map keeps its pixels, so picks stay true. */}
      <div class="hud">
        {snap?.company && (
          <>
            <SceneMarks />
            {viewMode.value === 'moon' && (
              <>
                <Compass />
                <MapFilters />
              </>
            )}
            <TopBar />
            <TabRail />
            <DepthGauge />
            <TabPanel />
            {mapTool.value ? <ToolBar /> : <ContextPanel />}
            <AlertsList />
            <CompanionBubble />
            <NewsTicker />
          </>
        )}
        {snap && !snap.company && <FoundingScreen />}
        <AwayScreen />
        <CatchUpOverlay />
        <ErrorBanner />
      </div>
      <Tooltip />
    </div>
  );
}
