import { useState } from 'react';
import SettingsTab from './SettingsTab';
import FieldsTab from './FieldsTab';
import MembersTab from './MembersTab';

const TABS = { settings: 'Settings', fields: 'Custom Fields', members: 'Members' };

// One workspace's editor, opened from Configure. Each tab is its own component.
export default function WorkspaceEditor({ client, onSave }) {
  const [tab, setTab] = useState('settings');
  return (
    <div className="ws-editor">
      <div className="ws-tabs" role="tablist">
        {Object.entries(TABS).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key}
            className={`ws-tab${tab === key ? ' active' : ''}`} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>
      <div className="ws-editor-body">
        {tab === 'settings' && <SettingsTab client={client} onSave={onSave} />}
        {tab === 'fields'   && <FieldsTab client={client} onSave={onSave} />}
        {tab === 'members'  && <MembersTab client={client} />}
      </div>
    </div>
  );
}
