import io
import json
import unittest
from unittest.mock import patch, Mock
from wsgiref.util import setup_testing_defaults

import server


class ServerTests(unittest.TestCase):
    def request(self, body, origin='http://localhost'):
        env = {}
        setup_testing_defaults(env)
        env.update(REQUEST_METHOD='POST', PATH_INFO='/api/check', HTTP_HOST='localhost',
                   HTTP_ORIGIN=origin, CONTENT_TYPE='application/json', CONTENT_LENGTH=str(len(body)))
        env['wsgi.input'] = io.BytesIO(body)
        status = []
        data = b''.join(server.app(env, lambda code, headers, *args: status.append(int(code[:3]))))
        return status[0], json.loads(data)

    def test_input(self):
        self.assertEqual(self.request(b'{}')[0], 200)
        self.assertEqual(self.request(b'{')[0], 400)
        self.assertEqual(self.request(b'{"text":42}')[0], 400)
        self.assertEqual(self.request(b'{}', 'https://other.invalid')[0], 403)
        self.assertEqual(self.request(b' ' * (server.MAX_BODY_BYTES + 1))[0], 413)

    @patch.object(server, 'RATE_LIMIT', 0)
    def test_limit(self):
        self.assertEqual(self.request(b'{"text":"test"}')[0], 429)

    @patch.object(server, 'get_passport_key', return_value='test')
    @patch.object(server._session, 'get', return_value=Mock(text='{}'))
    def test_failed_check(self, *_):
        self.assertEqual(self.request(b'{"text":"test"}')[0], 502)

    def test_chunks_preserve_text(self):
        text = ('여름날의 원고.  단락\n' * 180) + '끝'
        self.assertEqual(''.join(server.split_text_clean(text)), text)
