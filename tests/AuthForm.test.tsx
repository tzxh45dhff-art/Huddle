/** UI test: use the form the way a person would, by typing and clicking. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

import { AuthForm } from '@/features/auth/components/AuthForm'

const show = (onSubmit = jest.fn().mockResolvedValue(undefined)) => {
  render(
    <MemoryRouter>
      <AuthForm mode="signin" onSubmit={onSubmit} />
    </MemoryRouter>,
  )
  return { onSubmit, user: userEvent.setup() }
}

describe('<AuthForm />', () => {
  it('shows what is wrong and sends nothing when the form is empty', async () => {
    const { onSubmit, user } = show()
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(screen.getByText('Enter your email')).toBeInTheDocument()
    expect(screen.getByText('Enter your password')).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('clears a message as soon as you start fixing that box', async () => {
    const { user } = show()
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await user.type(screen.getByPlaceholderText('you@example.com'), 'a')

    expect(screen.queryByText('Enter your email')).not.toBeInTheDocument()
    expect(screen.getByText('Enter your password')).toBeInTheDocument()
  })

  it('sends what was typed', async () => {
    const { onSubmit, user } = show()
    await user.type(screen.getByPlaceholderText('you@example.com'), 'aditi@example.com')
    await user.type(screen.getByPlaceholderText('At least 8 characters'), 'longenough')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(onSubmit).toHaveBeenCalledWith({ name: '', email: 'aditi@example.com', password: 'longenough' })
  })

  it('shows the server’s reason when signing in fails', async () => {
    const { user } = show(jest.fn().mockRejectedValue(new Error('Wrong email or password')))
    await user.type(screen.getByPlaceholderText('you@example.com'), 'aditi@example.com')
    await user.type(screen.getByPlaceholderText('At least 8 characters'), 'longenough')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByText('Wrong email or password')).toBeInTheDocument()
  })
})
