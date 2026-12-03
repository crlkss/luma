package api

import (
    "crypto/subtle"
    "net/http"
    "os"

    "github.com/gin-gonic/gin"
    "tiramisu/internal/gostorm/torr"
)

func multiversoShare(c *gin.Context) {
    secret := os.Getenv("MULTIVERSO_GOSTORM_CONTROL")
    if secret == "" || subtle.ConstantTimeCompare([]byte(secret), []byte(c.GetHeader("X-Multiverso-Control"))) != 1 {
        c.Status(http.StatusForbidden)
        return
    }

    var request struct {
        Hash string `json:"hash"`
        Enabled bool `json:"enabled"`
    }
    if c.ShouldBindJSON(&request) != nil {
        c.Status(http.StatusBadRequest)
        return
    }
    active := torr.PeekTorrent(request.Hash)
    if active == nil || active.Torrent == nil {
        c.Status(http.StatusNotFound)
        return
    }
    if request.Enabled {
        active.AllowDataUpload()
    } else {
        active.DisallowDataUpload()
    }
    c.Status(http.StatusNoContent)
}
