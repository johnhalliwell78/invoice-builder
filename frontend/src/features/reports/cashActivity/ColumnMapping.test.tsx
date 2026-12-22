import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { file, range, reportFixture, workers } from './reviewTestUtils';
import { StatementReview } from './StatementReview';

const headers = ['Ignore', 'Invoice;number', 'Date', 'Money', 'Code', '<b>ID</b>'];
const labels = ['Transaction ID', 'Booking date', 'Reference', 'Amount', 'Currency'];

async function mount() {
  const fixture = reportFixture();
  function Page() {
    return <StatementReview report={fixture.useReport()} range={range} />;
  }
  render(<Page />, { wrapper: fixture.wrapper });
  const user = userEvent.setup();
  const input = () => screen.getByLabelText('Statement CSV');
  const button = (name: string) => screen.getByRole('button', { name });
  const checkbox = () => screen.getByRole('checkbox', { name: 'Map columns' });
  const field = (name: string) => screen.getByRole('combobox', { name });
  await user.upload(input(), file);
  async function preview() {
    await user.click(checkbox());
    await user.selectOptions(field('Delimiter'), ';');
    await user.click(button('Preview headers'));
    const worker = workers[workers.length - 1];
    expect(worker.messages[0]).toMatchObject({ type: 'preview', delimiter: ';' });
    worker.send({ type: 'preview', runId: worker.runId, headers });
    expect(worker.terminated).toBe(true);
  }
  async function assign() {
    for (const [index, label] of labels.entries()) {
      await user.selectOptions(field(label), ['5', '2', '1', '3', '4'][index]);
    }
  }
  return { ...fixture, input, button, checkbox, user, field, preview, assign };
}

it('previews locally, requires all five distinct assignments and compares by column index', async () => {
  const { preview, user, field, button, assign, fetchReport, client } = await mount();
  await preview();
  expect(fetchReport).not.toHaveBeenCalled();
  expect(field('Transaction ID')).toHaveTextContent('<b>ID</b>');
  expect(field('Transaction ID').querySelector('b')).toBeNull();
  expect(field('Reference')).toHaveTextContent('Invoice;number');
  expect(button('Compare')).toBeDisabled();
  await assign();
  await user.selectOptions(field('Amount'), '4');
  expect(screen.getByRole('alert')).toHaveTextContent(/different column/i);
  expect(button('Compare')).toBeDisabled();
  await user.selectOptions(field('Amount'), '3');
  await user.click(button('Compare'));
  await waitFor(() => expect(workers).toHaveLength(2));
  const mapping = {
    delimiter: ';',
    columns: { transaction_id: 5, booked_on: 2, reference: 1, amount: 3, currency: 4 },
  };
  expect(workers[1].messages[0]).toMatchObject({ type: 'start', file, range, mapping });
  expect(fetchReport).toHaveBeenCalledTimes(1);
  workers[1].ready();
  await act(() => client.refetchQueries());
  expect(workers[1].terminated).toBe(true);
  expect(workers[2].messages[0]).toMatchObject({ type: 'start', file, range, mapping });
  workers[2].ready();
  await user.selectOptions(field('Amount'), '0');
  expect(screen.queryByRole('table')).toBeNull();
  expect(workers[2].terminated).toBe(true);
  expect(fetchReport).toHaveBeenCalledTimes(2);
});

it('forgets assignments on replacement even when both files have identical headers', async () => {
  const { preview, assign, button, user, input, checkbox, field } = await mount();
  await preview();
  await assign();
  expect(button('Compare')).toBeEnabled();
  await user.upload(input(), new File(['second'], 'same.csv'));
  expect(checkbox()).not.toBeChecked();
  expect(screen.queryByText('Invoice;number')).toBeNull();
  await preview();
  expect(button('Compare')).toBeDisabled();
  expect(field('Reference')).not.toHaveValue('1');
  await user.selectOptions(field('Delimiter'), ',');
  expect(screen.queryByRole('combobox', { name: 'Reference' })).toBeNull();
  expect(button('Compare')).toBeDisabled();
  await user.click(checkbox());
  expect(button('Compare')).toBeEnabled();
});

it('ignores delayed header preview after cancellation and keeps header error text private', async () => {
  const { button, user, checkbox, input, fetchReport } = await mount();
  await user.click(checkbox());
  await user.click(button('Preview headers'));
  await user.click(button('Cancel'));
  const [first] = workers;
  expect(first.terminated).toBe(true);
  expect(input()).toHaveFocus();
  await user.upload(input(), file);
  await user.click(checkbox());
  await user.click(button('Preview headers'));
  first.send({ type: 'preview', runId: first.runId, headers });
  expect(screen.queryByRole('combobox', { name: 'Reference' })).toBeNull();
  workers[1].send({ type: 'error', runId: workers[1].runId, record: 1, code: 'HEADER' });
  expect(screen.getByRole('alert')).toHaveTextContent(/header/i);
  expect(document.body).not.toHaveTextContent('Invoice;number');
  expect(button('Compare')).toBeDisabled();
  expect(fetchReport).not.toHaveBeenCalled();
});
