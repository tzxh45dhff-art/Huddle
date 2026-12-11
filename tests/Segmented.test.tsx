/** Component test: props go in, clicks come out. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { Segmented } from '@/features/party/Segmented'

describe('<Segmented />', () => {
  it('draws one button per value and marks the chosen one', () => {
    render(<Segmented label="Questions each" values={[3, 5, 8]} value={5} onChange={() => {}} />)

    expect(screen.getAllByRole('radio')).toHaveLength(3)
    expect(screen.getByRole('radio', { name: '5' })).toBeChecked()
    expect(screen.getByRole('radio', { name: '8' })).not.toBeChecked()
  })

  it('tells its parent which one was clicked', async () => {
    const onChange = jest.fn()
    render(<Segmented label="Questions each" values={[3, 5, 8]} value={5} onChange={onChange} />)

    await userEvent.setup().click(screen.getByRole('radio', { name: '8' }))

    expect(onChange).toHaveBeenCalledWith(8)
  })
})
