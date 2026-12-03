package main

import (
    "flag"
    "os"

    gostorm "tiramisu/internal/gostorm"
    "tiramisu/internal/gostorm/settings"
)

func main() {
    port := flag.String("port", "18090", "loopback HTTP port")
    state := flag.String("state", ".", "GoStorm state directory")
    flag.Parse()
    if err := os.MkdirAll(*state, 0700); err != nil {
        panic(err)
    }

    settings.Args = &settings.ExecArgs{IP: "127.0.0.1", Port: *port, Path: *state}
    settings.Path = *state
    gostorm.Start()
    select {}
}
