// Per-user access lists vs pages added later.
//
// Saving a user stores every page they may see at that moment, so a page added
// afterwards (Equipment) used to be missing for everyone ever saved, the super
// admin included. Someone who had every page now gets the new ones too; someone
// who was deliberately limited stays limited.

import { describe, expect, it } from 'vitest'
import { navForRole, navForUser } from './nav'

const paths = (items) => items.map((i) => i.path)

describe('navForUser', () => {
  it('a saved list that had every page also shows pages added later', () => {
    const before = paths(navForRole('sa')).filter((p) => p !== '/equipment')
    const nav = paths(navForUser({ role: 'sa', access: before }))
    expect(nav).toContain('/equipment')
    expect(nav).toEqual(paths(navForRole('sa')))
  })

  it('a deliberately limited list stays limited, with no new pages', () => {
    const nav = paths(navForUser({ role: 'a', access: ['/dashboard', '/valet'] }))
    expect(nav).toEqual(['/dashboard', '/valet'])
  })

  it('no list means everything the role allows', () => {
    expect(paths(navForUser({ role: 'a', access: [] }))).toEqual(paths(navForRole('a')))
  })

  it('staff never get admin pages, whatever is stored', () => {
    expect(paths(navForUser({ role: 'e', access: ['/dashboard', '/equipment'] }))).not.toContain('/equipment')
  })
})
