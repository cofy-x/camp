//go:build !linux

package layerfs

import "errors"

func checkMount(string) error  { return errors.New("LayerFS requires Linux") }
func clearMounts(string) error { return errors.New("LayerFS requires Linux") }
