"""Chromium Web Bluetooth -> emulated peripheral -> native firmware port.

Only Chromium's simulated central is enabled. No physical BLE device is used.
"""
import asyncio
import base64
import ctypes as c
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys, os
import threading
from playwright.async_api import async_playwright
from arm_test import Board

ADDRESS = '00:00:00:08:01:23'
SERVICE = '2c0b97f0-a163-47f7-9ede-50189dc37d63'
CHAR = '2c0b97f1-a163-47f7-9ede-50189dc37d63'


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *unused):
        pass


async def exercise(p, url, board):
    assert board.test_init() == 1
    link = (c.c_uint32 * 3)(1, 1, 1)
    target = c.create_string_buffer(192)
    browser = await p.chromium.launch(channel="chromium", executable_path=os.getenv("SOUND_TEST_BROWSER"), args=["--enable-features=WebBluetooth,BraveWebBluetoothAPI"])
    central = await browser.new_browser_cdp_session()

    async def ble(method, **params):
        return await central.send('BluetoothEmulation.' + method, params)

    await ble('enable',state='powered-on',leSupported=True)
    page = await browser.new_page(viewport={'width':390,'height':844})
    tab = await page.context.new_cdp_session(page)
    await tab.send('DeviceAccess.enable')
    await page.goto(url)
    await ble('simulatePreconnectedPeripheral',address=ADDRESS,name='STR1 lab',manufacturerData=[],knownServiceUuids=[SERVICE])
    service = await ble('addService',address=ADDRESS,serviceUuid=SERVICE)
    char = await ble('addCharacteristic',serviceId=service['serviceId'],characteristicUuid=CHAR,properties={'read':True,'write':True})
    operations = []
    prompts = asyncio.Queue()
    tab.on('DeviceAccess.deviceRequestPrompted',prompts.put_nowait)
    events = asyncio.Queue()
    central.on('BluetoothEmulation.gattOperationReceived',events.put_nowait)
    central.on('BluetoothEmulation.characteristicOperationReceived',events.put_nowait)

    async def request():
        await page.click('#upload',timeout=5000)
        while True:
            info = await asyncio.wait_for(prompts.get(), 5)
            if info['devices']:
                device, = info['devices']
                assert device['id']==ADDRESS,device
                await tab.send('DeviceAccess.selectPrompt',dict(id=info['id'],deviceId=device['id']))
                break
        while True:
            e = await asyncio.wait_for(events.get(),5)
            op = e['type']
            if op in ['connection','discovery']:
                assert e['address']==ADDRESS
                await ble('simulateGATTOperationResponse',address=ADDRESS,type=op,code=0)
                continue
            assert e['characteristicId']==char['characteristicId']
            params=dict(characteristicId=char['characteristicId'],type=op,code=0)
            if op=='write':
                assert e['writeType']=='write-with-response'
                frame=base64.b64decode(e['data'])
                assert board.tag_sound_write(link,0,1,0,frame,len(frame))==0
                operations.append(frame[1])
            else:
                assert op=='read'
                n=board.tag_sound_read(link,0,target,20)
                assert 0<n<=20
                params['data']=base64.b64encode(target.raw[:n]).decode()
            await ble('simulateCharacteristicOperationResponse',**params)
            if op=='read' and operations and operations[-1]==4:
                break
        await page.get_by_text('Device confirmed the saved sound.').wait_for(timeout=4000)
        board.sound_disconnect(link[0])
        assert board.test_boot()==1
        assert board.test_filter(1,1,target)==18
        assert int.from_bytes(target.raw[:2],'little')==523
        assert board.test_filter(1,0,target)==18
        assert int.from_bytes(target.raw[:2],'little')==3800
        assert operations==[1,2,3,4]
    try:
        await request()
    except Exception:
        print(operations,await page.inner_text('#transfer'),await page.inner_text('#compatibility'))
        raise
    finally:
        await browser.close()


async def main():
    root=Path(__file__).resolve().parents[2]/'www'
    with ThreadingHTTPServer(('127.0.0.1',0),partial(QuietHandler,directory=str(root))) as server:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        try:
            async with async_playwright() as p:
                await exercise(p,f'http://127.0.0.1:{server.server_port}/sounds.html',c.CDLL(sys.argv[1]))
                await exercise(p,f'http://127.0.0.1:{server.server_port}/sounds.html',Board(sys.argv[2]))
            print('Chromium Web Bluetooth and native and ARM firmware ports passed save, simulated restart and owner ring checks.')
        finally:
            server.shutdown()

asyncio.run(main())
