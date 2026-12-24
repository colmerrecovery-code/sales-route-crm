import { Link } from 'react-router-dom';
import { signOutEverywhere } from './Layout.jsx';
import { Drawer } from './Badges.jsx';
import { IconDownload } from './Icons.jsx';
import ThemePicker from './ThemePicker.jsx';
import { DRIVING_MODE } from '../services/features.js';
import { useState as useLocalState } from 'react';
import { autoDriveOn, setAutoDrive, locationOk } from '../services/autoDrive.js';

/* Driving Mode: open it, and whether it switches on by itself. */
function DrivingSettings({ onClose }) {
  const [auto, setAuto] = useLocalState(autoDriveOn);
  const flip = () => { setAutoDrive(!auto); setAuto(!auto); };
  return (<>
    <h3 style={{ margin: '4px 0 8px' }}>Driving Mode</h3>
    <Link className="btn block" to="/drive" onClick={onClose} style={{ marginBottom: 8 }}>Open Driving Mode</Link>
    {locationOk() && (
      <label className="check-row">
        <input type="checkbox" checked={auto} onChange={flip} />
        <span>Switch to Driving Mode automatically when I&rsquo;m driving</span>
      </label>
    )}
    <div style={{ height: 16 }} />
  </>);
}

/**
 * The account menu on a phone.
 *
 * On a computer these live at the bottom of the side menu. A phone has only
 * the tab bar, so until now there was no way on a phone to reach Plan &
 * billing, download your data, or sign out. The Today page opens this.
 */
export default function AccountSheet({ user, onClose, onSignOut }) {
  return (
    <Drawer title={user.full_name || 'Your account'} sub="Your account" onClose={onClose}>
      <p className="small muted" style={{ marginTop: 0 }}>Signed in as {user.email}</p>
      {DRIVING_MODE && <DrivingSettings onClose={onClose} />}
      <h3 style={{ margin: '4px 0 8px' }}>Screen colours</h3>
      <ThemePicker />
      <div style={{ height: 16 }} />
      <div className="list">
        {user.is_owner && (
          <Link className="btn primary block" to="/admin/beta" onClick={onClose}>Owner dashboard</Link>
        )}
        {user.team_id && (user.team_role === 'owner' || user.team_role === 'manager') && (
          <Link className="btn primary block" to="/team" onClick={onClose}>Team dashboard</Link>
        )}
        <Link className="btn block" to="/billing" onClick={onClose}>Plan &amp; billing</Link>
        <Link className="btn block" to="/team" onClick={onClose}>{user.team_name ? `Team: ${user.team_name}` : 'Team plan'}</Link>
        <Link className="btn block" to="/phone" onClick={onClose}>Add GoMichi to your Home Screen</Link>
        <a className="btn block" href="/GoMichi-written-instructions.pdf" target="_blank" rel="noreferrer" onClick={onClose}>Written instructions (PDF)</a>
        <Link className="btn block" to="/billing#data" onClick={onClose}><IconDownload />Download your data</Link>
        <button className="btn block ghost danger" onClick={onSignOut}>Sign out</button>
        <button className="btn block ghost" onClick={() => signOutEverywhere(onSignOut)}>Sign out on all devices</button>
      </div>
      <p className="small muted">Lost a phone? &ldquo;Sign out on all devices&rdquo; signs GoMichi out everywhere at once.</p>
      {user.home_address
        ? <p className="small muted">Trips start from {user.home_address}. To change it or your password, use GoMichi on a computer for now.</p>
        : <p className="small muted">To set where your trips start, or to change your password, use GoMichi on a computer for now.</p>}
    </Drawer>
  );
}
