#include <windows.h>
#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <mmdeviceapi.h>
#include <wrl.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fcntl.h>
#include <io.h>

using Microsoft::WRL::ComPtr;
using Microsoft::WRL::FtmBase;
using Microsoft::WRL::RuntimeClass;
using Microsoft::WRL::RuntimeClassFlags;
using Microsoft::WRL::ClassicCom;

class Activation final : public RuntimeClass<RuntimeClassFlags<ClassicCom>,
    IActivateAudioInterfaceCompletionHandler, FtmBase> {
public:
    HANDLE done = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    ComPtr<IAudioClient> client;
    HRESULT result = E_FAIL;
    ~Activation() { if (done) CloseHandle(done); }
    HRESULT STDMETHODCALLTYPE ActivateCompleted(IActivateAudioInterfaceAsyncOperation* operation) override {
        ComPtr<IUnknown> object;
        HRESULT status = operation->GetActivateResult(&result, &object);
        if (FAILED(status)) result = status;
        if (SUCCEEDED(result)) result = object.As(&client);
        SetEvent(done);
        return S_OK;
    }
};

int main(int argc, char** argv) {
    const bool rolling = argc == 3 && strcmp(argv[2], "--rolling") == 0;
    const DWORD pid = argc == 2 || rolling ? strtoul(argv[1], nullptr, 10) : 0;
    if (!pid || FAILED(CoInitializeEx(nullptr, COINIT_MULTITHREADED))) return 1;
    const auto activation = Microsoft::WRL::Make<Activation>();
    if (!activation || !activation->done) return 2;
    AUDIOCLIENT_ACTIVATION_PARAMS params{};
    params.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
    params.ProcessLoopbackParams.TargetProcessId = pid;
    params.ProcessLoopbackParams.ProcessLoopbackMode = PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE;
    PROPVARIANT blob{};
    blob.vt = VT_BLOB;
    blob.blob = {sizeof(params), reinterpret_cast<BYTE*>(&params)};
    ComPtr<IActivateAudioInterfaceAsyncOperation> operation;
    if (FAILED(ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
          __uuidof(IAudioClient), &blob, activation.Get(), &operation)) ||
        WaitForSingleObject(activation->done, 3500) != WAIT_OBJECT_0 ||
        FAILED(activation->result)) return 3;
    const auto client = activation->client;
    WAVEFORMATEX format{WAVE_FORMAT_PCM, 2, 48000, 192000, 4, 16, 0};
    if (FAILED(client->Initialize(AUDCLNT_SHAREMODE_SHARED,
           AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
           0, 0, &format, nullptr))) return 4;
    ComPtr<IAudioCaptureClient> capture;
    if (FAILED(client->GetService(IID_PPV_ARGS(&capture))) ||
        FAILED(client->Start())) return 5;
    _setmode(_fileno(stdout), _O_BINARY);
    int samples = 0, group = 0, sum = 0;
    const int requested = 18 * 8000;
    const ULONGLONG deadline = GetTickCount64() + 21000;
    ULONGLONG lastFlush = GetTickCount64();
    bool announced = false;
    while (rolling || (samples < requested && GetTickCount64() < deadline)) {
        UINT32 packets = 0;
        if (FAILED(capture->GetNextPacketSize(&packets))) return 6;
        if (!packets) { Sleep(8); continue; }
        BYTE* data = nullptr;
        UINT32 frames = 0;
        DWORD flags = 0;
        if (FAILED(capture->GetBuffer(&data, &frames, &flags, nullptr, nullptr))) return 7;
        const auto pcm = reinterpret_cast<const short*>(data);
        for (UINT32 i = 0; i < frames && (rolling || samples < requested); ++i) {
            if (!(flags & AUDCLNT_BUFFERFLAGS_SILENT)) sum += pcm[2*i] + pcm[2*i+1];
            if (++group != 6) continue;
            const short sample = static_cast<short>(sum / 12);
            if (!announced) { fputs("capturing\n", stderr); fflush(stderr); announced = true; }
            if (fwrite(&sample, sizeof(sample), 1, stdout) != 1) return 8;
            sum = group = 0;
            if (!rolling) ++samples;
        }
        if (FAILED(capture->ReleaseBuffer(frames))) return 9;
        if (rolling && GetTickCount64() - lastFlush >= 80) {
            if (fflush(stdout)) return 8;
            lastFlush = GetTickCount64();
        }
    }
    client->Stop();
    return samples == requested ? 0 : 10;
}
