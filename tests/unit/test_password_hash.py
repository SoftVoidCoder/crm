from utils import hash_password, password_needs_rehash, verify_password


def test_old_hashes_still_verify_and_get_rehashed():
    old = hash_password("secret", iterations=1000)
    assert verify_password("secret", old)
    assert password_needs_rehash(old)
    assert password_needs_rehash("plain-text-legacy")
    assert not password_needs_rehash(hash_password("secret"))
