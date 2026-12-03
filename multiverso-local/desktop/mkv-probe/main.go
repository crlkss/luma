package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	mkv "github.com/remko/go-mkvparse"
	"io"
	"net/http"
	"net/url"
	"os"
	"time"
)

const budget = 2 * 1024 * 1024

var incomplete = errors.New("metadata outside bounded prefix")
var masters = map[uint64]bool{0x1549A966: true, 0x1654AE6B: true, 0xAE: true, 0xE0: true, 0xE1: true}
var leaves = map[uint64]bool{0x2AD7B1: true, 0x4489: true, 0xD7: true, 0x83: true, 0x86: true, 0x536E: true, 0x22B59C: true, 0x22B59D: true, 0x9F: true, 0x23E383: true, 0x55AA: true, 0x55AB: true, 0x55AC: true, 0x55AF: true}

func vint(b []byte, id bool) (uint64, int, error) {
	if len(b) == 0 || b[0] == 0 {
		return 0, 0, incomplete
	}
	n := 1
	mask := byte(128)
	for b[0]&mask == 0 {
		n++
		mask >>= 1
	}
	if n > 8 || len(b) < n {
		return 0, 0, incomplete
	}
	v := uint64(b[0])
	if !id {
		v = uint64(b[0] &^ mask)
	}
	for i := 1; i < n; i++ {
		v = v<<8 | uint64(b[i])
	}
	return v, n, nil
}
func size(v int) []byte {
	n := 1
	for uint64(v) >= (uint64(1)<<uint(7*n))-1 {
		n++
	}
	b := make([]byte, n)
	x := v
	for i := n - 1; i >= 0; i-- {
		b[i] = byte(x)
		x >>= 8
	}
	b[0] |= byte(1 << uint(8-n))
	return b
}

// Only bounded metadata reaches the third-party parser. Codec blobs and unknown
// nested structures are excluded, including malicious declared allocation sizes.
func clean(b []byte, depth int) ([]byte, error) {
	if depth > 8 {
		return nil, errors.New("metadata nesting limit")
	}
	var out []byte
	for len(b) > 0 {
		id, ni, e := vint(b, true)
		if e != nil {
			return nil, e
		}
		length, ns, e := vint(b[ni:], false)
		if e != nil {
			return nil, e
		}
		h := ni + ns
		if length > uint64(len(b)-h) {
			return nil, incomplete
		}
		end := h + int(length)
		if masters[id] {
			inner, e := clean(b[h:end], depth+1)
			if e != nil {
				return nil, e
			}
			out = append(out, b[:ni]...)
			out = append(out, size(len(inner))...)
			out = append(out, inner...)
		} else if leaves[id] {
			if length > 4096 {
				return nil, errors.New("metadata field too large")
			}
			out = append(out, b[:end]...)
		}
		b = b[end:]
	}
	return out, nil
}
func sections(b []byte) ([]byte, error) {
	var out []byte
	found := false
	for len(b) > 0 {
		id, ni, e := vint(b, true)
		if e != nil {
			return nil, e
		}
		length, ns, e := vint(b[ni:], false)
		if e != nil {
			return nil, e
		}
		h := ni + ns
		if id == 0x18538067 {
			b = b[h:]
			continue
		}
		if id == 0x1F43B675 {
			break
		}
		if length > uint64(len(b)-h) {
			return nil, incomplete
		}
		end := h + int(length)
		if id == 0x1549A966 || id == 0x1654AE6B {
			part, e := clean(b[:end], 0)
			if e != nil {
				return nil, e
			}
			out = append(out, part...)
			if id == 0x1654AE6B {
				found = true
			}
		}
		b = b[end:]
		if found {
			return out, nil
		}
	}
	return nil, incomplete
}

type track struct {
	Index  int               `json:"index"`
	Number int64             `json:"track_number"`
	Type   string            `json:"codec_type"`
	Codec  string            `json:"codec_name"`
	Layout string            `json:"channel_layout,omitempty"`
	FPS    float64           `json:"fps,omitempty"`
	Tags   map[string]string `json:"tags"`
	Flags  map[string]int64  `json:"disposition"`
}
type handler struct {
	mkv.DefaultHandler
	Streams  []track
	Scale    float64
	Duration float64
	current  *track
}

func (h *handler) HandleMasterBegin(id mkv.ElementID, info mkv.ElementInfo) (bool, error) {
	if id == mkv.TrackEntryElement {
		h.current = &track{Index: len(h.Streams), Tags: map[string]string{"language": "und"}, Flags: map[string]int64{}}
	}
	return true, nil
}
func (h *handler) HandleMasterEnd(id mkv.ElementID, info mkv.ElementInfo) error {
	if id == mkv.TrackEntryElement && h.current != nil {
		h.Streams = append(h.Streams, *h.current)
		h.current = nil
	}
	return nil
}
func (h *handler) HandleInteger(id mkv.ElementID, v int64, info mkv.ElementInfo) error {
	if uint64(id) == 0x2AD7B1 {
		h.Scale = float64(v)
	}
	t := h.current
	if t == nil {
		return nil
	}
	switch uint64(id) {
	case 0xD7:
		t.Number = v
	case 0x83:
		t.Type = map[int64]string{1: "video", 2: "audio", 17: "subtitle"}[v]
	case 0x9F:
		if v == 1 {
			t.Layout = "mono"
		} else if v == 2 {
			t.Layout = "stereo"
		}
	case 0x23E383:
		if v > 0 {
			t.FPS = 1e9 / float64(v)
		}
	case 0x55AA:
		t.Flags["forced"] = v
	case 0x55AB:
		t.Flags["hearing_impaired"] = v
	case 0x55AC:
		t.Flags["visual_impaired"] = v
	case 0x55AF:
		t.Flags["comment"] = v
	}
	return nil
}
func (h *handler) HandleString(id mkv.ElementID, v string, info mkv.ElementInfo) error {
	t := h.current
	if t == nil {
		return nil
	}
	switch uint64(id) {
	case 0x22B59C:
		if _, ok := t.Tags["language_ietf"]; !ok {
			t.Tags["language"] = v
		}
	case 0x22B59D:
		t.Tags["language"] = v
		t.Tags["language_ietf"] = v
	case 0x536E:
		t.Tags["title"] = v
	case 0x86:
		t.Codec = map[string]string{"A_AAC": "aac", "A_AC3": "ac3", "A_EAC3": "eac3", "A_OPUS": "opus", "A_FLAC": "flac", "A_DTS": "dts", "A_MPEG/L3": "mp3", "V_MPEG4/ISO/AVC": "h264", "V_MPEGH/ISO/HEVC": "hevc", "S_TEXT/UTF8": "subrip", "S_TEXT/ASS": "ass", "S_TEXT/SSA": "ssa", "S_TEXT/WEBVTT": "webvtt", "S_HDMV/PGS": "hdmv_pgs_subtitle", "S_VOBSUB": "dvd_subtitle", "S_DVBSUB": "dvb_subtitle"}[v]
	}
	return nil
}
func (h *handler) HandleFloat(id mkv.ElementID, v float64, info mkv.ElementInfo) error {
	if uint64(id) == 0x4489 {
		h.Duration = v
	}
	return nil
}
func probe(address string, maxBytes int) (any, error) {
	u, e := url.Parse(address)
	if e != nil || u.User != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return nil, errors.New("HTTP URL required")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	client := &http.Client{CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) > 4 || req.URL.User != nil || (req.URL.Scheme != "http" && req.URL.Scheme != "https") {
			return errors.New("redirect rejected")
		}
		return nil
	}}
	if maxBytes <= 0 || maxBytes > budget {
		maxBytes = budget
	}
	limits := []int{65536, 262144, maxBytes}
	if maxBytes != budget {
		limits = []int{maxBytes}
	}
	for _, limit := range limits {
		req, e := http.NewRequestWithContext(ctx, "GET", address, nil)
		if e != nil {
			return nil, e
		}
		req.Header.Set("Range", fmt.Sprintf("bytes=0-%d", limit-1))
		req.Header.Set("Accept-Encoding", "identity")
		res, e := client.Do(req)
		if e != nil {
			return nil, e
		}
		if res.StatusCode != 200 && res.StatusCode != 206 {
			res.Body.Close()
			return nil, fmt.Errorf("HTTP %d", res.StatusCode)
		}
		b, e := io.ReadAll(io.LimitReader(res.Body, int64(limit)))
		res.Body.Close()
		if e != nil {
			return nil, e
		}
		if len(b) < 4 || !bytes.Equal(b[:4], []byte{0x1a, 0x45, 0xdf, 0xa3}) {
			return nil, errors.New("not Matroska")
		}
		data, e := sections(b)
		if e != nil {
			if errors.Is(e, incomplete) && len(b) == limit {
				continue
			}
			return nil, e
		}
		h := &handler{Scale: 1e6}
		if e = mkv.Parse(bytes.NewReader(data), h); e != nil {
			return nil, e
		}
		if len(h.Streams) == 0 {
			return nil, errors.New("no complete tracks")
		}
		return map[string]any{"streams": h.Streams, "format": map[string]any{"duration": h.Duration * h.Scale / 1e9}, "probe": "ebml", "bytes": len(b)}, nil
	}
	return nil, incomplete
}
func main() {
	var input struct {
		URL      string `json:"url"`
		MaxBytes int    `json:"maxBytes"`
	}
	if json.NewDecoder(io.LimitReader(os.Stdin, 16384)).Decode(&input) != nil {
		os.Exit(2)
	}
	result, err := probe(input.URL, input.MaxBytes)
	if err != nil {
		json.NewEncoder(os.Stdout).Encode(map[string]string{"error": err.Error()})
		os.Exit(1)
	}
	json.NewEncoder(os.Stdout).Encode(result)
}
