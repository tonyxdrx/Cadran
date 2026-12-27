//go:build !windows

package main

import "errors"

// TDeck ne vise que Windows. Ailleurs, « lancer » refuse plutôt que de promettre une fermeture
// complète qu'il ne tiendrait pas ; seuls les essais de « alerte » tournent sous Linux.
func entrerDansLeGroupe() error { return errors.New("Windows seulement") }

func surveillerParent(func()) {}
