import { useState } from 'react';
import Modal from '../shared/Modal';
import { useApp } from '../../context/AppContext';
import { updateClient, deleteClient, getClients, getClientDataCounts } from '../../lib/api';
import { useConfirm } from '../shared/ConfirmDialog';
import { resolveConfig } from '../../lib/clientConfig';
import WorkspaceEditor from './workspace/WorkspaceEditor';

// Workspace settings: the workspaces you own, each with Configure (settings, custom
// fields, members — components/modals/workspace/) and delete.
export default function ManageClientsModal({ open, onClose, onClientsChange }) {
  const { clientsList, setClientsList, showToast } = useApp();
  const [confirm, confirmDialog] = useConfirm();
  const [activeEditor, setActiveEditor] = useState(null);

  async function refresh() {
    const clients = await getClients();
    setClientsList(clients);
    onClientsChange?.(clients);
  }

  // Deleting a workspace cascades to every contact and offer under it, and there are no
  // platform backups to undo it with (Supabase Free plan — see db/RESTORE.md). So: say
  // what will actually be destroyed, and require the name typed out. A dialog you can
  // dismiss with a reflexive Enter is not a guard on an irreversible cascade.
  async function handleDelete(id, name) {
    let counts;
    try {
      counts = await getClientDataCounts(id);
    } catch (err) {
      console.error('Could not count client data:', err);
      showToast('Could not check what this would delete — aborted');
      return;
    }
    const ok = await confirm(
      `Permanently delete "${name}" and everything under it: ` +
      `${counts.contacts.toLocaleString()} contact${counts.contacts === 1 ? '' : 's'} and ` +
      `${counts.offers.toLocaleString()} offer${counts.offers === 1 ? '' : 's'}. ` +
      `This cannot be undone and there is no backup to restore from. ` +
      `Type the client's name to confirm.`,
      { danger: true, requireText: name }
    );
    if (!ok) return;
    try {
      await deleteClient(id);
      if (activeEditor === id) setActiveEditor(null);
      await refresh();
      showToast('Client deleted');
    } catch (err) {
      console.error('Delete failed:', err);
      showToast('Delete failed — check console');
    }
  }

  async function save(clientId, patch) {
    try {
      await updateClient(clientId, patch);
      await refresh();
      showToast('Saved');
    } catch (err) {
      console.error('Workspace save failed:', err);
      showToast('Save failed — check console');
    }
  }

  // Only workspaces this person owns: the settings, members and delete below are all
  // owner-only in RLS, so listing the rest would offer controls that get refused.
  const owned = clientsList.filter(c => c.role === 'owner');

  return (
    <Modal open={open} onClose={onClose} title="Workspace settings" width="740px">
      {owned.length === 0 ? (
        <p className="ws-muted">You don’t own a workspace.</p>
      ) : owned.map(c => {
        const editing = activeEditor === c.id;
        return (
          <div key={c.id} className="ws-item">
            <div className="ws-item-head">
              <div>
                <div className="ws-item-name">{c.name}</div>
                <div className="ws-item-sub">{resolveConfig(c).terminology.contacts}</div>
              </div>
              <button className={`btn-small${editing ? ' btn-primary' : ''}`} onClick={() => setActiveEditor(editing ? null : c.id)}>
                {editing ? 'Close' : 'Configure'}
              </button>
              <button className="btn-small btn-danger" aria-label={`Delete ${c.name}`} onClick={() => handleDelete(c.id, c.name)}>×</button>
            </div>
            {editing && <WorkspaceEditor client={c} onSave={patch => save(c.id, patch)} />}
          </div>
        );
      })}
      {confirmDialog}
    </Modal>
  );
}
