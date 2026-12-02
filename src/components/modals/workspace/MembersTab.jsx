import { useState, useEffect } from 'react';
import { useApp } from '../../../context/AppContext';
import { useConfirm } from '../../shared/ConfirmDialog';
import { getClientUsers, addClientUser, removeClientUser } from '../../../lib/api';

// Who's in the workspace. Adding needs the person to have signed up already:
// add_client_member resolves an existing auth user by email (see root CLAUDE.md).
export default function MembersTab({ client }) {
  const { showToast } = useApp();
  const [confirm, confirmDialog] = useConfirm();
  const [members, setMembers] = useState([]);
  const [email, setEmail] = useState('');
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    getClientUsers(client.id).then(setMembers).catch(err => console.error('Load members failed:', err));
  }, [client.id]);

  async function handleAdd() {
    const address = email.trim();
    if (!address) return;
    setAdding(true);
    try {
      await addClientUser(client.id, address);
      setMembers(await getClientUsers(client.id));
      setEmail('');
      showToast(`${address} added`);
    } catch (err) {
      showToast(err.message || 'Failed to add user');
    } finally {
      setAdding(false);
    }
  }

  async function handleRemove(userId, who) {
    // Revokes access only — their contacts stay. No type-to-confirm needed.
    if (!await confirm(`Remove ${who} from this client?`)) return;
    try {
      await removeClientUser(client.id, userId);
      setMembers(m => m.filter(u => u.user_id !== userId));
      showToast('Member removed');
    } catch (err) {
      showToast(err.message || 'Failed to remove user');
    }
  }

  return (
    <div className="ws-form">
      {confirmDialog}
      <div>
        <div className="ws-label">Current Members</div>
        {members.length === 0 ? (
          <div className="ws-hint">No members yet.</div>
        ) : members.map(m => (
          <div key={m.user_id} className="ws-member">
            <div>
              <span>{m.email || m.user_id}</span>
              <span className={`ws-role${m.role === 'owner' ? ' owner' : ''}`}>{m.role}</span>
            </div>
            {m.role !== 'owner' && (
              <button type="button" className="btn-small btn-danger" onClick={() => handleRemove(m.user_id, m.email)}>Remove</button>
            )}
          </div>
        ))}
      </div>

      <div>
        <div className="ws-label">Invite by Email</div>
        <div className="ws-invite">
          <input type="email" className="ws-input" value={email} placeholder="user@example.com"
            onChange={e => setEmail(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleAdd()} />
          <button type="button" className="btn-primary btn-small" onClick={handleAdd} disabled={adding}>{adding ? '…' : 'Add'}</button>
        </div>
        <div className="ws-hint ws-hint-after">User must already have a Taraform account.</div>
      </div>
    </div>
  );
}
