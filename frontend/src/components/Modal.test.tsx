import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import i18n from '@/i18n';
import { Modal } from './Modal';

function Harness() {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      <Modal open={open} title="Payment" onClose={() => setOpen(false)}>
        <input aria-label="Amount" value={value} onChange={(e) => setValue(e.target.value)} />
        <button disabled>Disabled</button>
      </Modal>
    </>
  );
}

it('keeps keyboard focus in the modal across rerenders and restores the trigger', async () => {
  const user = userEvent.setup();
  await i18n.changeLanguage('de');
  try {
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Open' });
    await user.click(trigger);
    const close = screen.getByRole('button', { name: 'Schließen' });
    const amount = screen.getByRole('textbox');
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(amount).toHaveFocus();
    await user.keyboard('123');
    expect(amount).toHaveValue('123');
    await user.tab();
    expect(close).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  } finally {
    await act(async () => { await i18n.changeLanguage('en'); });
  }
});

it('wraps to the last usable control when a responsive action is hidden by CSS', async () => {
  const user = userEvent.setup();
  render(
    <Modal open title="Payment" onClose={() => {}}>
      <input aria-label="Amount" />
      <div style={{ display: 'none' }}><button>Hidden action</button></div>
    </Modal>,
  );
  await user.tab({ shift: true });
  expect(screen.getByRole('textbox')).toHaveFocus();
});
